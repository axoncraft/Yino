//! 语音前脑低延迟记忆召回：零网络阻塞，仅使用 L0 `palace` 缓存与本地侧车词法检索。

use std::collections::HashSet;
use std::path::Path;

use yino_config::YinoConfig;
use yino_domain::DisclosurePolicy;
use yino_memory::{MEMORY_GLOBAL_NAMESPACE_REF, MemoryHub, MemoryHybridQuery, MemoryHybridScope};
use yino_persona::{
    FatigueLevel,
    constants::{
        MEMORY_TOUCH_COOLDOWN_MS, MEMORY_TOUCH_IDLE_GAP_MS, MEMORY_TOUCH_MIN_FAMILIARITY,
        MEMORY_TOUCH_MIN_SCORE_BP, PERSONA_ASSEMBLY_BUDGET_MS,
    },
    domain::scene_frame::{Audience, Channel, Daypart, PersonaMode, SceneFrame, resolve_mode},
    infrastructure::{PersonaStore, persona_store_path},
};

const VOICE_RECALL_LIMIT: usize = 3;
const VOICE_RECALL_MAX_TOKENS: usize = 320;
const TOUCH_SEARCH_LIMIT: usize = 3;
const TOUCH_SUMMARY_MAX_CHARS: usize = 80;

/// 为当前语音话语生成精简记忆提示（绝不发起远端 Embedding HTTP，保证低延迟）。
///
/// 仅在 [`DisclosurePolicy::PrivateOnly`] 下允许检索个人记忆；其余受众一律 fail-closed 返回 `None`。
#[must_use]
pub(crate) fn recall_for_voice_turn(
    config_path: &Path,
    config: &YinoConfig,
    utterance: &str,
    disclosure: DisclosurePolicy,
) -> Option<String> {
    if disclosure != DisclosurePolicy::PrivateOnly {
        return None;
    }
    let focused = yino_memory::extract_query_focus(utterance);
    let query_text = if focused.trim().is_empty() {
        utterance.trim()
    } else {
        focused.trim()
    };
    if query_text.is_empty() {
        return None;
    }
    let hub = MemoryHub::shared_for_config(config_path, config).ok()?;
    let lib = hub.personal_library().ok()?;
    let hits = lib.search(
        &MemoryHybridQuery {
            query_text: query_text.to_owned(),
            query_embedding: None,
            limit: VOICE_RECALL_LIMIT,
            now_ms: yino_time::unix_now_ms(),
            scope: Some(MemoryHybridScope {
                user_ref: None,
                namespace_ref: MEMORY_GLOBAL_NAMESPACE_REF.to_owned(),
            }),
            kinds: None,
            time_range: None,
            max_tokens: Some(VOICE_RECALL_MAX_TOKENS),
            modality: None,
            tags: None,
            since_ms: None,
        },
        None,
        hub.vector_store(),
    );
    if hits.is_empty() {
        return None;
    }
    let mut lines = Vec::with_capacity(hits.len());
    for hit in hits {
        if hit.record.disputed || (!hit.record.palace_anchor && hit.score_basis_points < 2_400) {
            continue;
        }
        let summary = hit
            .record
            .record
            .source_trace
            .as_ref()
            .map(|t| t.summary.trim())
            .unwrap_or("");
        if summary.is_empty() {
            continue;
        }
        let mut line = format!("- {summary}");
        if let Some(anti) = hit
            .record
            .anti_pattern
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            line.push_str(&format!("（避免：{anti}）"));
        }
        if hit.record.upstream_disputed {
            line.push_str("（上游存在争议，请核实）");
        }
        lines.push(line);
    }
    (!lines.is_empty()).then(|| lines.join("\n"))
}

struct TouchCandidate {
    uri: String,
    summary: String,
    score_bp: u16,
    disputed: bool,
    upstream_disputed: bool,
}

fn sanitize_touch_summary(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|ch| !ch.is_control() && !matches!(ch, '<' | '>' | '#' | '`' | '*'))
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(TOUCH_SUMMARY_MAX_CHARS).collect()
}

fn select_touch_hit(
    candidates: Vec<TouchCandidate>,
    cooling_uris: &HashSet<String>,
) -> Option<TouchCandidate> {
    candidates.into_iter().find(|candidate| {
        !candidate.uri.is_empty()
            && !candidate.summary.is_empty()
            && candidate.score_bp >= MEMORY_TOUCH_MIN_SCORE_BP
            && !candidate.disputed
            && !candidate.upstream_disputed
            && !cooling_uris.contains(&candidate.uri)
    })
}

/// 共同记忆安全轻触的命中结果。
pub(crate) struct SharedMemoryTouch {
    /// 可直接追加到 `persona_tail` 末尾的轻触文本块。
    pub(crate) tail_block: String,
    /// 命中的共同记忆卡片 URI，用于情绪遥测追踪。
    pub(crate) card_uri: String,
}

/// 复用调用方已加载的 `owner` 与 `state` 执行共同记忆安全轻触（避免重复查身份与读状态）。
#[must_use]
pub(crate) fn recall_shared_memory_touch_with_state(
    config_path: &Path,
    config: &YinoConfig,
    utterance: &str,
    disclosure: DisclosurePolicy,
    client_channel: yino_client_identity::ClientChannel,
    owner: &str,
    state: &yino_persona::PersonaState,
) -> Option<SharedMemoryTouch> {
    if disclosure != DisclosurePolicy::PrivateOnly {
        return None;
    }
    let query_text = utterance.trim();
    if query_text.is_empty() {
        return None;
    }
    let started = std::time::Instant::now();
    let now_ms = yino_time::unix_now_ms();
    if state.familiarity < MEMORY_TOUCH_MIN_FAMILIARITY
        || state.decayed_fatigue_level(now_ms) == FatigueLevel::High
    {
        return None;
    }
    let channel = match client_channel {
        yino_client_identity::ClientChannel::App => Channel::App,
        yino_client_identity::ClientChannel::Desktop => Channel::Desktop,
        yino_client_identity::ClientChannel::Tui => Channel::Tui,
        yino_client_identity::ClientChannel::Cli => Channel::Cli,
        yino_client_identity::ClientChannel::Webhook
        | yino_client_identity::ClientChannel::Cron
        | yino_client_identity::ClientChannel::Goal => Channel::Other,
    };
    let idle_gap_ms = now_ms.saturating_sub(state.updated_at_ms);
    let scene = SceneFrame::new(
        channel,
        Audience::Private,
        Daypart::Afternoon,
        false,
        idle_gap_ms,
    );
    if idle_gap_ms < MEMORY_TOUCH_IDLE_GAP_MS && resolve_mode(state, &scene) != PersonaMode::Casual
    {
        return None;
    }
    let root = yino_config::runtime_yino_root_path(config_path).ok()?;
    let path = persona_store_path(&root);
    if !path.exists() {
        return None;
    }
    let cooling_since = now_ms.saturating_sub(MEMORY_TOUCH_COOLDOWN_MS);
    let persisted_recent =
        crate::runtime_persona_context::with_cached_persona_store(&root, |store| {
            store
                .recent_memory_touches(owner, cooling_since)
                .unwrap_or_default()
        })?;
    if started.elapsed().as_millis() >= u128::from(PERSONA_ASSEMBLY_BUDGET_MS) {
        return None;
    }
    let hub = MemoryHub::shared_for_config(config_path, config).ok()?;
    let lib = hub.personal_library().ok()?;
    let hits = lib.search(
        &MemoryHybridQuery {
            query_text: query_text.to_owned(),
            query_embedding: None,
            limit: TOUCH_SEARCH_LIMIT,
            now_ms,
            scope: Some(MemoryHybridScope {
                user_ref: None,
                namespace_ref: MEMORY_GLOBAL_NAMESPACE_REF.to_owned(),
            }),
            kinds: None,
            time_range: None,
            max_tokens: Some(VOICE_RECALL_MAX_TOKENS),
            modality: None,
            tags: Some(vec!["shared".to_owned()]),
            since_ms: None,
        },
        None,
        hub.vector_store(),
    );
    let candidates: Vec<TouchCandidate> = hits
        .into_iter()
        .map(|hit| {
            let uri = hit.record.record.content_ref.clone().unwrap_or_default();
            let summary = sanitize_touch_summary(
                hit.record
                    .record
                    .source_trace
                    .as_ref()
                    .map_or("", |trace| trace.summary.as_str()),
            );
            TouchCandidate {
                uri,
                summary,
                score_bp: hit.score_basis_points,
                disputed: hit.record.disputed,
                upstream_disputed: hit.record.upstream_disputed,
            }
        })
        .collect();
    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let remaining_ms = PERSONA_ASSEMBLY_BUDGET_MS.saturating_sub(elapsed_ms);
    if remaining_ms < 5 {
        return None;
    }
    let cooling_uris: HashSet<String> = persisted_recent.into_iter().collect();
    let chosen = select_touch_hit(candidates, &cooling_uris)?;
    let mut writer = PersonaStore::open_with_busy_timeout(&path, remaining_ms).ok()?;
    let claimed = writer
        .claim_memory_touch(owner, &chosen.uri, now_ms, MEMORY_TOUCH_COOLDOWN_MS)
        .ok()?;
    if !claimed {
        return None;
    }
    Some(SharedMemoryTouch {
        tail_block: format!("\n[共同记忆]\n- {}", chosen.summary),
        card_uri: chosen.uri,
    })
}

/// 共同记忆安全轻触：仅在私聊、非高疲劳、非 Incident（或空闲重逢）时，
/// 检索带 `shared` 标签且无争议的记忆卡片，并受 7 天冷却约束。
///
/// 冷却配额通过库内单条原子 UPSERT 抢占（跨进程一致），命中后才注入提示；
/// 全过程受人格装配预算约束，任何一步超预算或抢不到冷却立即放弃本轮轻触。
///
/// 返回可直接追加到 `persona_tail` 末尾的单行轻触文本；不满足条件时返回 `None`。
#[cfg(test)]
#[must_use]
pub(crate) fn recall_shared_memory_touch(
    config_path: &Path,
    config: &YinoConfig,
    utterance: &str,
    disclosure: DisclosurePolicy,
    client_channel: yino_client_identity::ClientChannel,
) -> Option<String> {
    if disclosure != DisclosurePolicy::PrivateOnly {
        return None;
    }
    let query_text = utterance.trim();
    if query_text.is_empty() {
        return None;
    }
    let root = yino_config::runtime_yino_root_path(config_path).ok()?;
    let path = persona_store_path(&root);
    if !path.exists() {
        return None;
    }
    let channel = match client_channel {
        yino_client_identity::ClientChannel::App => Channel::App,
        yino_client_identity::ClientChannel::Desktop => Channel::Desktop,
        yino_client_identity::ClientChannel::Tui => Channel::Tui,
        yino_client_identity::ClientChannel::Cli => Channel::Cli,
        yino_client_identity::ClientChannel::Webhook
        | yino_client_identity::ClientChannel::Cron
        | yino_client_identity::ClientChannel::Goal => Channel::Other,
    };
    let owner = crate::runtime_principal_context::load_run_principal(&root, channel.as_token())
        .ok()
        .flatten()?
        .owner_id
        .as_str()
        .to_owned();
    let state = crate::runtime_persona_context::with_cached_persona_store(&root, |store| {
        store.load_state(&owner).ok().flatten()
    })
    .flatten()?;
    recall_shared_memory_touch_with_state(
        config_path,
        config,
        utterance,
        disclosure,
        client_channel,
        &owner,
        &state,
    )
    .map(|touch| touch.tail_block)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_recall_returns_none_on_blank_utterance() {
        let dir = yino_test_support::test_temp_dir();
        let cfg_path = dir.path().join("config.toml");
        let cfg = YinoConfig::default();
        assert!(
            recall_for_voice_turn(&cfg_path, &cfg, "   ", DisclosurePolicy::PrivateOnly).is_none()
        );
    }

    #[test]
    fn voice_recall_blocks_non_private_disclosure() {
        let dir = yino_test_support::test_temp_dir();
        let cfg_path = dir.path().join("config.toml");
        let cfg = YinoConfig::default();
        assert!(
            recall_for_voice_turn(&cfg_path, &cfg, "帮我回忆偏好", DisclosurePolicy::Workspace)
                .is_none()
        );
        assert!(
            recall_for_voice_turn(&cfg_path, &cfg, "帮我回忆偏好", DisclosurePolicy::Global)
                .is_none()
        );
    }

    #[test]
    fn touch_blocks_non_private_disclosure_without_touching_store() {
        let dir = yino_test_support::test_temp_dir();
        let cfg_path = dir.path().join("config.toml");
        let cfg = YinoConfig::default();
        for disclosure in [DisclosurePolicy::Workspace, DisclosurePolicy::Global] {
            assert!(
                recall_shared_memory_touch(
                    &cfg_path,
                    &cfg,
                    "还记得那件事吗",
                    disclosure,
                    yino_client_identity::ClientChannel::App,
                )
                .is_none()
            );
        }
        assert!(!yino_persona::infrastructure::persona_store_path(dir.path()).exists());
    }

    #[test]
    fn touch_selection_rejects_low_score_disputed_and_cooling() {
        let candidates = vec![
            TouchCandidate {
                uri: "mem://low".to_owned(),
                summary: "低分".to_owned(),
                score_bp: MEMORY_TOUCH_MIN_SCORE_BP - 1,
                disputed: false,
                upstream_disputed: false,
            },
            TouchCandidate {
                uri: "mem://disputed".to_owned(),
                summary: "争议".to_owned(),
                score_bp: 5_000,
                disputed: true,
                upstream_disputed: false,
            },
            TouchCandidate {
                uri: "mem://upstream".to_owned(),
                summary: "上游争议".to_owned(),
                score_bp: 5_000,
                disputed: false,
                upstream_disputed: true,
            },
            TouchCandidate {
                uri: "mem://cooling".to_owned(),
                summary: "冷却中".to_owned(),
                score_bp: 5_000,
                disputed: false,
                upstream_disputed: false,
            },
            TouchCandidate {
                uri: "mem://fresh".to_owned(),
                summary: "可用摘要".to_owned(),
                score_bp: MEMORY_TOUCH_MIN_SCORE_BP,
                disputed: false,
                upstream_disputed: false,
            },
        ];
        let mut cooling = HashSet::new();
        cooling.insert("mem://cooling".to_owned());
        let chosen = select_touch_hit(candidates, &cooling).expect("应选中唯一合格候选");
        assert_eq!(chosen.uri, "mem://fresh");
    }

    #[test]
    fn touch_summary_strips_markup_and_truncates() {
        let raw = format!(
            "**<b>标题</b>**\n`代码` {}",
            "很长的一段共同记忆描述".repeat(20)
        );
        let clean = sanitize_touch_summary(&raw);
        assert!(clean.chars().count() <= TOUCH_SUMMARY_MAX_CHARS);
        for ch in ['<', '>', '*', '`', '\n'] {
            assert!(!clean.contains(ch), "不得包含字符 {ch}");
        }
    }
}

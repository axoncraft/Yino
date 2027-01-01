//! 语音通道只读人格尾段装配：复用主缓存池，严格遵守群聊脱敏边界与语音相关性筛选。

use std::path::Path;

use yino_client_identity::ClientChannel;
use yino_domain::DisclosurePolicy;
use yino_persona::{
    PersonaCore, PersonaState,
    domain::{
        expression_policy::resolve_expression,
        scene_frame::{Audience, Channel},
    },
    infrastructure::StyleEntry,
};

use super::{PersonaSceneInput, load_state_and_style, scene_frame};

const MAX_VOICE_STYLE_ITEMS: usize = 6;
const MAX_VOICE_TAIL_BYTES: usize = 768;

/// 语音回合人格装配结果：同时带出动态尾段、默认语气标签与复用的 `(owner, state)`。
pub(crate) struct VoicePersonaAssembly {
    /// 可追加至消息尾部的动态人格文本。
    pub(crate) tail: String,
    /// 封闭集合默认语气标签（`warm/cheerful/serious/empathetic/urgent/neutral`）。
    pub(crate) tone_hint: &'static str,
    /// 私聊场景下已加载的 `(owner_id, PersonaState)`，供共同记忆轻触复用。
    pub(crate) owner_and_state: Option<(String, PersonaState)>,
}

fn voice_category_rank(category: &str) -> u8 {
    match category {
        "tone" => 0,
        "delivery" => 1,
        "boundary" => 2,
        "workflow" => 3,
        "format" => 4,
        _ => 5,
    }
}

fn select_voice_styles(entries: &[StyleEntry], channel: Channel) -> Vec<&StyleEntry> {
    let channel_scope = format!("channel:{}", channel.as_token());
    let mut selected: Vec<&StyleEntry> = entries
        .iter()
        .filter(|entry| {
            entry.scope == "global"
                || entry.scope == "channel:voice"
                || entry.scope == channel_scope
        })
        .collect();
    selected.sort_by(|a, b| {
        voice_category_rank(&a.category)
            .cmp(&voice_category_rank(&b.category))
            .then_with(|| a.style_id.cmp(&b.style_id))
    });
    selected
}

/// 为语音前脑装配动态尾段与默认语气标签（只读、零新建连接池，绝不混入 `static_system` 前缀）。
///
/// 非 [`DisclosurePolicy::PrivateOnly`] 场景严格返回脱敏中性视图，不读取私聊情绪、疲劳或习得风格。
#[must_use]
pub(crate) fn assemble_voice_persona(
    config_path: &Path,
    client_channel: ClientChannel,
    disclosure: DisclosurePolicy,
) -> Option<VoicePersonaAssembly> {
    if disclosure != DisclosurePolicy::PrivateOnly {
        return Some(VoicePersonaAssembly {
            tail: "[人格动态状态]\nmode: group\ncause: 群聊场景\nguard: 回归基线".to_owned(),
            tone_hint: "neutral",
            owner_and_state: None,
        });
    }
    let root = yino_config::runtime_yino_root_path(config_path).ok()?;
    let channel = match client_channel {
        ClientChannel::App => Channel::App,
        ClientChannel::Desktop => Channel::Desktop,
        ClientChannel::Tui => Channel::Tui,
        ClientChannel::Cli => Channel::Cli,
        ClientChannel::Webhook | ClientChannel::Cron | ClientChannel::Goal => Channel::Other,
    };
    let loaded = load_state_and_style(&root, channel).ok()?;
    let core = PersonaCore::builtin_default();
    let now_ms = yino_time::unix_now_ms();
    let scene = scene_frame(
        &PersonaSceneInput {
            channel,
            audience: Audience::Private,
            has_workspace: false,
        },
        &loaded.state,
        now_ms,
    );
    let directive = resolve_expression(&core, &loaded.state, &scene, now_ms);
    let mut out = format!(
        "[人格动态状态]\n{}",
        yino_persona::render_dynamic(&directive)
    );
    let candidates = select_voice_styles(&loaded.style.entries, channel);
    let mut style_lines = Vec::new();
    let header = "\n[已发布偏好]";
    let mut projected_len = out.len() + header.len();
    for entry in candidates.into_iter().take(MAX_VOICE_STYLE_ITEMS) {
        let line = format!("\n- {}", entry.text.trim());
        if projected_len + line.len() > MAX_VOICE_TAIL_BYTES {
            break;
        }
        projected_len += line.len();
        style_lines.push(line);
    }
    if !style_lines.is_empty() {
        out.push_str(header);
        for line in style_lines {
            out.push_str(&line);
        }
    }
    let owner_and_state = (!loaded.owner.is_empty()).then_some((loaded.owner, loaded.state));
    Some(VoicePersonaAssembly {
        tail: out,
        tone_hint: directive.tone_hint,
        owner_and_state,
    })
}

/// 为语音前脑生成动态尾段上下文。
#[must_use]
pub(crate) fn load_voice_persona_tail(
    config_path: &Path,
    client_channel: ClientChannel,
    disclosure: DisclosurePolicy,
) -> Option<String> {
    assemble_voice_persona(config_path, client_channel, disclosure).map(|v| v.tail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_private_voice_tail_is_desensitized_and_skips_store() {
        let dir = yino_test_support::test_temp_dir();
        let cfg_path = dir.path().join("config.toml");
        let tail = load_voice_persona_tail(
            &cfg_path,
            ClientChannel::Desktop,
            DisclosurePolicy::Workspace,
        )
        .expect("群聊仍返回中性脱敏尾段");
        assert!(tail.contains("mode: group"));
        assert!(tail.contains("群聊场景"));
        assert!(!tail.contains("已发布偏好"));
    }

    #[test]
    fn voice_style_selection_filters_non_voice_scopes_and_prioritizes_tone() {
        let entry = |id: &str, category: &str, scope: &str, text: &str| StyleEntry {
            style_id: id.to_owned(),
            text: text.to_owned(),
            published_at_ms: Some(1_000),
            category: category.to_owned(),
            scope: scope.to_owned(),
        };
        let entries = vec![
            entry("1", "format", "scene:session_title", "标题不超过20字"),
            entry("2", "format", "channel:feishu", "飞书分点排版"),
            entry("3", "format", "global", "全局格式习惯"),
            entry("4", "delivery", "global", "结论先行"),
            entry("5", "tone", "channel:voice", "语音语气柔和"),
            entry("6", "tone", "channel:desktop", "桌面语气自然"),
        ];
        let selected = select_voice_styles(&entries, Channel::Desktop);
        let ids: Vec<&str> = selected.iter().map(|e| e.style_id.as_str()).collect();
        assert_eq!(ids, vec!["5", "6", "4", "3"]);
    }
}

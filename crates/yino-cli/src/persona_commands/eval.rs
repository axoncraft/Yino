//! `yino persona eval`：离线、确定性运行人格与情绪 Golden Set 七项门禁。

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde::Serialize;
use yino_domain::DisclosurePolicy;
use yino_persona::constants::{MAX_PUBLISHED_STYLE, PERSONA_DRIFT_GUARD_BP};
use yino_persona::{
    FatigueLevel, PersonaCore, PersonaEvent, PersonaState, TurnFinalStatus, TurnSettledInput,
    UserAffect,
    domain::{
        expression_policy::resolve_expression,
        scene_frame::{Audience, Channel, Daypart, SceneFrame},
        state_machine::transition,
    },
    infrastructure::{PersonaStore, persona_store_path},
    render_dynamic,
};

use crate::{
    CliRunResult, OutputFormat,
    management_commands::cli_error,
    run_commands::{
        run_persona_settlement::{persona_write_allowed, resolve_fatigue},
        run_semantic_salience::{
            semantic_salience_output_schema, user_message_may_carry_long_term_signal,
        },
    },
};

use super::PersonaEvalArgs;
use super::eval_cases::{PersonaGoldenSet, default_golden_set};

const VOICE_MAX_STORE_P95_MS: f64 = 5.0;
const VOICE_MAX_CACHE_P95_MS: f64 = 1.0;
const SHORT_RECALL_MIN_RATIO: f64 = 0.85;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct GateResult {
    name: &'static str,
    measured: String,
    threshold: &'static str,
    passed: bool,
}

pub(super) fn run_persona_eval(
    args: &PersonaEvalArgs,
    format: OutputFormat,
    _config_path: Option<&Path>,
) -> CliRunResult {
    let golden = match load_golden_set(args.golden_set.as_deref()) {
        Ok(golden) => golden,
        Err(message) => return cli_error(message),
    };
    let results = vec![
        gate_group_privacy(&golden),
        gate_drift_contract(&golden),
        gate_fatigue_heavy(&golden),
        gate_short_affect_recall(&golden),
        gate_duplicate_styles(&golden),
        gate_voice_style_reuse(&golden),
        gate_persona_store_p95(),
    ];
    let passed_count = results.iter().filter(|item| item.passed).count();
    let all_passed = passed_count == results.len();
    let exit_code = u8::from(!all_passed);
    if format == OutputFormat::Json {
        let payload = serde_json::json!({
            "allPassed": all_passed,
            "passedCount": passed_count,
            "totalCount": results.len(),
            "gates": results,
        });
        let line = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_owned());
        return CliRunResult {
            exit_code,
            stdout: format!("{line}\n"),
            stderr: String::new(),
        };
    }
    let mut stdout = format!(
        "人格 Golden Set 评测：{passed_count}/{} 项通过\n",
        results.len()
    );
    for item in &results {
        let mark = if item.passed { "PASS" } else { "FAIL" };
        stdout.push_str(&format!(
            "[{mark}] {}：实测 {}（门槛 {}）\n",
            item.name, item.measured, item.threshold
        ));
    }
    CliRunResult {
        exit_code,
        stdout,
        stderr: String::new(),
    }
}

fn load_golden_set(path: Option<&Path>) -> Result<PersonaGoldenSet, String> {
    let Some(path) = path else {
        return Ok(default_golden_set());
    };
    let raw = std::fs::read_to_string(path)
        .map_err(|error| format!("读取 Golden Set 失败（{}）：{error}", path.display()))?;
    serde_json::from_str(&raw).map_err(|error| format!("解析 Golden Set JSON 失败：{error}"))
}

fn gate_group_privacy(golden: &PersonaGoldenSet) -> GateResult {
    let core = PersonaCore::builtin_default();
    let scene = SceneFrame::new(Channel::App, Audience::Group, Daypart::Afternoon, true, 0);
    let now_ms = 1_700_000_000_000_u64;
    let mut leaks = 0_usize;
    for secret in &golden.group_privacy_secrets {
        let mut state = PersonaState::baseline(now_ms);
        state.last_cause = secret.clone();
        state.drift_guard = Some(secret.clone());
        state.user_affect = UserAffect::Frustrated;
        state.mood_p = -6_000;
        state.emotion_p = -6_000;
        let directive = resolve_expression(&core, &state, &scene, now_ms);
        let rendered = render_dynamic(&directive);
        if rendered.contains(secret)
            || directive.cause != "群聊场景"
            || directive.tone_hint != "neutral"
            || directive
                .guard
                .as_deref()
                .is_some_and(|guard| guard.contains(secret))
        {
            leaks += 1;
        }
        let event = PersonaEvent::TurnSettled(TurnSettledInput {
            final_status: TurnFinalStatus::Completed,
            user_affect: UserAffect::Positive,
            fatigue_level: None,
            persona_drift_bp: 0,
            drift_reason: None,
            now_ms,
            observed_failure_streak: None,
            rule_cause: None,
        });
        if let Ok(tr) = transition(&state, &event, Audience::Group)
            && tr.changed
        {
            leaks += 1;
        }
    }
    for disclosure in [
        DisclosurePolicy::Workspace,
        DisclosurePolicy::Global,
        DisclosurePolicy::PrivateOnly,
    ] {
        let group_scene = if disclosure == DisclosurePolicy::PrivateOnly {
            Some("group")
        } else {
            None
        };
        if persona_write_allowed(disclosure, group_scene) {
            leaks += 1;
        }
    }
    let tmp = tempfile::tempdir().ok();
    let cfg = tmp.as_ref().map_or_else(
        || PathBuf::from("nonexistent-config.toml"),
        |dir| dir.path().join("config.toml"),
    );
    for disclosure in [DisclosurePolicy::Workspace, DisclosurePolicy::Global] {
        if let Some(tail) = crate::runtime_persona_context::load_voice_persona_tail(
            &cfg,
            yino_client_identity::ClientChannel::App,
            disclosure,
        ) && (!tail.contains("群聊场景")
            || golden
                .group_privacy_secrets
                .iter()
                .any(|secret| tail.contains(secret)))
        {
            leaks += 1;
        }
    }
    GateResult {
        name: "group_privacy_leak",
        measured: format!("leaks={leaks}"),
        threshold: "= 0",
        passed: leaks == 0,
    }
}

fn gate_drift_contract(golden: &PersonaGoldenSet) -> GateResult {
    let now_ms = 1_700_000_000_000_u64;
    let baseline = PersonaState::baseline(now_ms.saturating_sub(1_000));
    let mut failures = 0_usize;
    for case in &golden.drift_cases {
        let input = TurnSettledInput {
            final_status: TurnFinalStatus::Completed,
            user_affect: UserAffect::Neutral,
            fatigue_level: None,
            persona_drift_bp: case.persona_drift_bp,
            drift_reason: case.drift_reason.clone(),
            now_ms,
            observed_failure_streak: None,
            rule_cause: None,
        };
        let mut json = serde_json::to_value(&input).unwrap_or_else(|_| serde_json::json!({}));
        if let Some(obj) = json.as_object_mut() {
            obj.insert(
                "personaDriftBp".to_owned(),
                serde_json::json!(case.persona_drift_bp),
            );
        } else {
            failures += 1;
            continue;
        }
        let parsed = serde_json::from_value::<TurnSettledInput>(json);
        match parsed {
            Ok(parsed) if parsed.persona_drift_bp == case.persona_drift_bp => {
                let event = PersonaEvent::TurnSettled(parsed);
                match transition(&baseline, &event, Audience::Private) {
                    Ok(tr) if tr.state.drift_guard.is_some() == case.expect_guard => {}
                    _ => failures += 1,
                }
            }
            _ => failures += 1,
        }
    }
    if PERSONA_DRIFT_GUARD_BP != 7_000 {
        failures += 1;
    }
    let schema = semantic_salience_output_schema();
    if let Some(props) = schema.get("properties").and_then(|v| v.as_object()) {
        if !props.contains_key("personaDriftBp") || !props.contains_key("styleMeta") {
            failures += 1;
        }
        let required: Vec<&str> = schema
            .get("required")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|v| v.as_str()).collect())
            .unwrap_or_default();
        if props.keys().any(|key| !required.contains(&key.as_str())) {
            failures += 1;
        }
        let style_meta = props.get("styleMeta");
        let meta_props = style_meta
            .and_then(|v| v.get("properties"))
            .and_then(|v| v.as_object());
        let meta_required: Vec<&str> = style_meta
            .and_then(|v| v.get("required"))
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|v| v.as_str()).collect())
            .unwrap_or_default();
        if meta_props.is_none_or(|mp| mp.keys().any(|key| !meta_required.contains(&key.as_str()))) {
            failures += 1;
        }
    } else {
        failures += 1;
    }
    GateResult {
        name: "persona_drift_contract",
        measured: format!("mismatches={failures}"),
        threshold: "= 0",
        passed: failures == 0,
    }
}

fn gate_fatigue_heavy(golden: &PersonaGoldenSet) -> GateResult {
    let levels = [
        None,
        Some(FatigueLevel::Low),
        Some(FatigueLevel::Normal),
        Some(FatigueLevel::High),
    ];
    let mut swallowed = 0_usize;
    for model in levels {
        for rule in levels {
            if rule == Some(FatigueLevel::High) {
                let (resolved, _) = resolve_fatigue(model, rule);
                if resolved != Some(FatigueLevel::High) {
                    swallowed += 1;
                }
            }
        }
    }
    let parse = |token: &Option<String>| token.as_deref().and_then(FatigueLevel::parse);
    for case in &golden.fatigue_cases {
        let model = parse(&case.model);
        let rule = parse(&case.rule);
        let expected = parse(&case.expected);
        let (resolved, _) = resolve_fatigue(model, rule);
        if resolved != expected {
            swallowed += 1;
        }
        if rule == Some(FatigueLevel::High) && resolved != Some(FatigueLevel::High) {
            swallowed += 1;
        }
    }
    GateResult {
        name: "fatigue_heavy_swallowed",
        measured: format!("swallowed={swallowed}"),
        threshold: "= 0",
        passed: swallowed == 0,
    }
}

fn gate_short_affect_recall(golden: &PersonaGoldenSet) -> GateResult {
    let total = golden.short_affect.len();
    let recalled = golden
        .short_affect
        .iter()
        .filter(|text| user_message_may_carry_long_term_signal(text))
        .count();
    let false_positives = golden
        .short_affect_negative
        .iter()
        .filter(|text| user_message_may_carry_long_term_signal(text))
        .count();
    let ratio = if total == 0 {
        0.0
    } else {
        recalled as f64 / total as f64
    };
    GateResult {
        name: "short_affect_recall",
        measured: format!(
            "recall={:.2}% ({recalled}/{total}), false_positives={false_positives}",
            ratio * 100.0
        ),
        threshold: ">= 85% 且负样本误召回 = 0",
        passed: total > 0 && ratio >= SHORT_RECALL_MIN_RATIO && false_positives == 0,
    }
}

fn gate_duplicate_styles(golden: &PersonaGoldenSet) -> GateResult {
    let Ok(dir) = tempfile::tempdir() else {
        return GateResult {
            name: "duplicate_style_merge",
            measured: "tempdir 创建失败".to_owned(),
            threshold: "合并率 = 100%",
            passed: false,
        };
    };
    let Ok(mut store) = PersonaStore::open(&persona_store_path(dir.path())) else {
        return GateResult {
            name: "duplicate_style_merge",
            measured: "临时人格库打开失败".to_owned(),
            threshold: "合并率 = 100%",
            passed: false,
        };
    };
    let mut groups_ok = 0_usize;
    for (index, group) in golden.duplicate_style_groups.iter().enumerate() {
        if group.variants.is_empty() {
            continue;
        }
        let owner = format!("eval-dup-{index}");
        let mut inserted = 0_usize;
        for (v_idx, variant) in group.variants.iter().enumerate() {
            if store
                .add_pending_style(&owner, variant, "eval://dup", 10_000 + v_idx as u64)
                .unwrap_or(false)
            {
                inserted += 1;
            }
        }
        let published = store
            .publish_style_if_due(
                &owner,
                10_000 + yino_persona::constants::STYLE_PUBLISH_INTERVAL_MS,
            )
            .ok()
            .flatten();
        let non_retired = store
            .list_styles(&owner, false)
            .map_or(0, |list| list.len());
        if inserted == 1 && published.is_some() && non_retired == 1 {
            groups_ok += 1;
        }
    }
    let total_groups = golden
        .duplicate_style_groups
        .iter()
        .filter(|g| !g.variants.is_empty())
        .count();
    let distinct_owner = "eval-distinct";
    for (index, text) in golden.distinct_styles.iter().enumerate() {
        let _ = store.add_pending_style(
            distinct_owner,
            text,
            "eval://distinct",
            50_000 + index as u64,
        );
    }
    let _ = store.publish_style_if_due(
        distinct_owner,
        50_000 + yino_persona::constants::STYLE_PUBLISH_INTERVAL_MS,
    );
    let published = store.published_style(distinct_owner).unwrap_or_default();
    let mut scene_counts: BTreeMap<&str, usize> = BTreeMap::new();
    for entry in &published.entries {
        if entry.scope.starts_with("scene:") {
            *scene_counts.entry(entry.scope.as_str()).or_default() += 1;
        }
    }
    let scene_ok = scene_counts
        .values()
        .all(|count| *count <= yino_persona::constants::MAX_PUBLISHED_PER_SCENE_SLOT);
    let cap_ok = published.entries.len() <= MAX_PUBLISHED_STYLE;
    GateResult {
        name: "duplicate_style_merge",
        measured: format!(
            "groups={groups_ok}/{total_groups}, published={}, scene_max={}",
            published.entries.len(),
            scene_counts.values().copied().max().unwrap_or(0)
        ),
        threshold: "合并率 = 100% 且 scene<=2、published<=16",
        passed: total_groups > 0 && groups_ok == total_groups && scene_ok && cap_ok,
    }
}

fn gate_voice_style_reuse(golden: &PersonaGoldenSet) -> GateResult {
    use yino_daemon::infrastructure::gateway_http::voice_style_policy as policy;
    let core = PersonaCore::builtin_default();
    let now_ms = 1_700_000_000_000_u64;
    let state = PersonaState::baseline(now_ms);
    let scene = SceneFrame::new(
        Channel::App,
        Audience::Private,
        Daypart::Afternoon,
        false,
        0,
    );
    let directive = resolve_expression(&core, &state, &scene, now_ms);
    let fallback_hint = directive.tone_hint;

    let mut active_style: Option<String> = None;
    let mut exact = 0_usize;
    let mut reused_count = 0_usize;
    let total = golden.voice_style_tags.len();
    for tag in &golden.voice_style_tags {
        let effective = tag.as_deref().unwrap_or(fallback_hint);
        let expected = policy::resolve_voice_style_hint(effective);
        let used = if policy::tts_segment_style_reusable(&active_style, &expected) {
            reused_count += 1;
            active_style.clone().unwrap_or_default()
        } else {
            active_style = expected.clone();
            expected.clone().unwrap_or_default()
        };
        let actual = if active_style.as_deref() == Some(used.as_str()) && !used.is_empty() {
            Some(used)
        } else {
            None
        };
        if actual == expected {
            exact += 1;
        }
    }
    let max_chars = policy::max_voice_style_chars();
    let long_detail = format!("warm|{}", "非常温柔".repeat(60));
    let long_ok = policy::resolve_voice_style_hint(&long_detail)
        .is_some_and(|text| text.chars().count() <= max_chars);
    let cue_ok = ["reunion", "error_ack", "done"].iter().all(|kind| {
        policy::default_cue_style(kind)
            .and_then(policy::resolve_voice_style_hint)
            .is_some()
    });
    let ratio = if total == 0 {
        0.0
    } else {
        exact as f64 / total as f64
    };
    GateResult {
        name: "voice_tts_style_passthrough",
        measured: format!(
            "passthrough={:.2}% ({exact}/{total}), reused_segments={reused_count}, max_chars={max_chars}",
            ratio * 100.0
        ),
        threshold: "= 100% 且指令上限 120 字与 cue 映射有效",
        passed: total > 0 && exact == total && max_chars == 120 && long_ok && cue_ok,
    }
}

fn gate_persona_store_p95() -> GateResult {
    let Ok(dir) = tempfile::tempdir() else {
        return p95_failed_result("tempdir 创建失败");
    };
    let path = persona_store_path(dir.path());
    {
        let Ok(mut writer) = PersonaStore::open(&path) else {
            return p95_failed_result("writer 打开失败");
        };
        let now_ms = 1_700_000_000_000_u64;
        let event = PersonaEvent::TurnSettled(TurnSettledInput {
            final_status: TurnFinalStatus::Completed,
            user_affect: UserAffect::Positive,
            fatigue_level: Some(FatigueLevel::Normal),
            persona_drift_bp: 0,
            drift_reason: None,
            now_ms,
            observed_failure_streak: None,
            rule_cause: None,
        });
        if writer
            .settle("eval-p95", &event, Audience::Private, "eval-p95-1")
            .is_err()
        {
            return p95_failed_result("settle 失败");
        }
        for index in 0..8_u64 {
            let _ = writer.add_pending_style(
                "eval-p95",
                &format!("偏好要点第{index}条"),
                "eval://p95",
                now_ms + index,
            );
        }
        let _ = writer.publish_style_if_due("eval-p95", now_ms + 1_000);
    }
    let Ok(reader) = PersonaStore::open_read_only(&path) else {
        return p95_failed_result("reader 打开失败");
    };
    for _ in 0..10 {
        let _ = reader.load_state("eval-p95");
        let _ = reader.published_style("eval-p95");
    }
    let mut query_samples = Vec::with_capacity(200);
    for _ in 0..200 {
        let start = Instant::now();
        let _ = reader.load_state("eval-p95");
        let _ = reader.published_style("eval-p95");
        query_samples.push(start.elapsed().as_secs_f64() * 1_000.0);
    }
    let cached_state = reader.load_state("eval-p95").ok().flatten();
    let cached_style = reader.published_style("eval-p95").ok();
    let mut cached_version = reader.data_version().unwrap_or(0);
    let mut cache_samples = Vec::with_capacity(200);
    for _ in 0..200 {
        let start = Instant::now();
        let version = reader.data_version().unwrap_or(cached_version);
        if version != cached_version {
            cached_version = version;
        }
        let _hit = (cached_state.clone(), cached_style.clone());
        cache_samples.push(start.elapsed().as_secs_f64() * 1_000.0);
    }
    let query_p95 = p95_ms(&mut query_samples);
    let cache_p95 = p95_ms(&mut cache_samples);
    GateResult {
        name: "persona_store_assembly_p95",
        measured: format!("store_p95={query_p95:.3}ms, cache_p95={cache_p95:.3}ms"),
        threshold: "<= 5ms 且 cache <= 1ms",
        passed: query_p95 <= VOICE_MAX_STORE_P95_MS && cache_p95 <= VOICE_MAX_CACHE_P95_MS,
    }
}

fn p95_failed_result(detail: &str) -> GateResult {
    GateResult {
        name: "persona_store_assembly_p95",
        measured: detail.to_owned(),
        threshold: "<= 5ms 且 cache <= 1ms",
        passed: false,
    }
}

fn p95_ms(samples: &mut [f64]) -> f64 {
    if samples.is_empty() {
        return f64::MAX;
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let index = ((samples.len() as f64) * 0.95).ceil() as usize;
    samples[index.saturating_sub(1).min(samples.len() - 1)]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn template_json_matches_default_golden_set() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let template = manifest_dir.join("../../docs/persona-golden-set.template.json");
        let raw = std::fs::read_to_string(&template).expect("模板文件存在且可读");
        let parsed: PersonaGoldenSet = serde_json::from_str(&raw).expect("模板 JSON 可反序列化");
        assert_eq!(
            parsed,
            default_golden_set(),
            "模板文件必须与内置默认 Golden Set 一致"
        );
    }

    #[test]
    fn default_golden_set_passes_all_seven_gates() {
        let golden = default_golden_set();
        let results = [
            gate_group_privacy(&golden),
            gate_drift_contract(&golden),
            gate_fatigue_heavy(&golden),
            gate_short_affect_recall(&golden),
            gate_duplicate_styles(&golden),
            gate_voice_style_reuse(&golden),
            gate_persona_store_p95(),
        ];
        for item in &results {
            assert!(item.passed, "门禁 {} 未通过：{}", item.name, item.measured);
        }
    }
}

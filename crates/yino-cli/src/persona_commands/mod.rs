//! `yino persona`：人格状态查看、基线重置与 Golden Set 离线评测命令。

use std::path::{Path, PathBuf};

use clap::{Args, Subcommand};
use yino_persona::{
    Audience, PersonaEvent, PersonaState,
    infrastructure::{PersonaStore, PersonaStoreError, persona_store_path},
};

use crate::{
    CliRunResult, OutputFormat,
    management_commands::{cli_error, json_result, resolved_config_path},
};

mod eval;
mod eval_cases;

use eval::run_persona_eval;

/// `yino persona` 参数。
#[derive(Debug, Clone, Args, PartialEq, Eq)]
pub struct PersonaCommand {
    /// 子命令。
    #[command(subcommand)]
    pub command: PersonaSubcommand,
}

/// `yino persona` 子命令集合。
#[derive(Debug, Clone, Subcommand, PartialEq, Eq)]
pub enum PersonaSubcommand {
    /// 查看当前人格状态、心境与习得风格统计。
    Status(PersonaStatusArgs),
    /// 将人格状态重置回基线（必须提供原因）。
    Reset(PersonaResetArgs),
    /// 运行人格与情绪 Golden Set 离线门禁评测。
    Eval(PersonaEvalArgs),
}

/// `yino persona status` 参数。
#[derive(Debug, Clone, Args, PartialEq, Eq)]
pub struct PersonaStatusArgs {
    /// 以 JSON 格式输出（也可配合全局 `--format json`）。
    #[arg(long)]
    pub json: bool,
    /// 指定要查看的 owner 标识；缺省自动解析当前 principal 或库内首个 owner。
    #[arg(long)]
    pub owner: Option<String>,
}

/// `yino persona reset` 参数。
#[derive(Debug, Clone, Args, PartialEq, Eq)]
pub struct PersonaResetArgs {
    /// 重置原因（必填非空，写入转移日志用于审计）。
    #[arg(long)]
    pub reason: String,
    /// 指定要重置的 owner 标识。
    #[arg(long)]
    pub owner: Option<String>,
}

/// `yino persona eval` 参数。
#[derive(Debug, Clone, Args, PartialEq, Eq)]
pub struct PersonaEvalArgs {
    /// 可选外部 Golden Set JSON 文件路径；缺省使用内置评测集。
    #[arg(long)]
    pub golden_set: Option<PathBuf>,
}

/// 运行 `yino persona` 命令。
pub(crate) fn run_persona(
    command: &PersonaCommand,
    format: OutputFormat,
    config_path: Option<&Path>,
) -> CliRunResult {
    match &command.command {
        PersonaSubcommand::Status(args) => run_status(args, format, config_path),
        PersonaSubcommand::Reset(args) => run_reset(args, format, config_path),
        PersonaSubcommand::Eval(args) => run_persona_eval(args, format, config_path),
    }
}

fn store_path_for(config_path: Option<&Path>) -> Result<PathBuf, CliRunResult> {
    let cfg = resolved_config_path(config_path).map_err(cli_error)?;
    let root =
        yino_config::runtime_yino_root_path(&cfg).map_err(|error| cli_error(format!("{error}")))?;
    Ok(persona_store_path(&root))
}

fn root_for(config_path: Option<&Path>) -> Result<PathBuf, CliRunResult> {
    let cfg = resolved_config_path(config_path).map_err(cli_error)?;
    yino_config::runtime_yino_root_path(&cfg).map_err(|error| cli_error(format!("{error}")))
}

fn resolve_owner(
    explicit: Option<&str>,
    root: &Path,
    store: Option<&PersonaStore>,
) -> Option<String> {
    if let Some(owner) = explicit.map(str::trim).filter(|value| !value.is_empty()) {
        return Some(owner.to_owned());
    }
    if let Ok(Some(principal)) = crate::runtime_principal_context::load_run_principal(root, "cli") {
        return Some(principal.owner_id.as_str().to_owned());
    }
    store
        .and_then(|store| store.list_owner_ids().ok())
        .and_then(|owners| owners.into_iter().next())
}

fn state_payload(state: &PersonaState, state_exists: bool, now_ms: u64) -> serde_json::Value {
    let mood = state.decayed_mood_vector(now_ms);
    let emotion = state.decayed_emotion_vector(now_ms);
    serde_json::json!({
        "exists": state_exists,
        "revision": state.revision,
        "mood": { "p": mood.p, "a": mood.a, "d": mood.d },
        "emotion": { "p": emotion.p, "a": emotion.a, "d": emotion.d },
        "fatigueLevel": state.decayed_fatigue_level(now_ms).as_token(),
        "failureStreak": state.effective_failure_streak(now_ms),
        "warmthOffset": state.decayed_warmth_offset(now_ms),
        "familiarity": state.familiarity,
        "driftGuard": state.drift_guard,
        "lastCause": state.last_cause,
    })
}

fn run_status(
    args: &PersonaStatusArgs,
    format: OutputFormat,
    config_path: Option<&Path>,
) -> CliRunResult {
    let as_json = args.json || format == OutputFormat::Json;
    let store_path = match store_path_for(config_path) {
        Ok(path) => path,
        Err(result) => return result,
    };
    if !store_path.exists() {
        if as_json {
            return json_result(&serde_json::json!({
                "schema": "yino-persona-v2",
                "exists": false,
                "ownerId": args.owner,
                "moodLabel": "steady",
                "note": "人格库尚未创建，当前使用基线人格（未建库）",
            }));
        }
        return CliRunResult {
            exit_code: 0,
            stdout: "人格库尚未创建，当前使用基线人格（schema=v2，未建库）\n".to_owned(),
            stderr: String::new(),
        };
    }
    let store = match PersonaStore::open_read_only(&store_path) {
        Ok(store) => store,
        Err(error @ PersonaStoreError::SchemaMismatch { .. }) => {
            return cli_error(format!("{error}"));
        }
        Err(error) => return cli_error(format!("人格库不可用：{error}")),
    };
    let root = match root_for(config_path) {
        Ok(root) => root,
        Err(result) => return result,
    };
    let owner = resolve_owner(args.owner.as_deref(), &root, Some(&store));
    let Some(owner) = owner else {
        if as_json {
            return json_result(&serde_json::json!({
                "schema": "yino-persona-v2",
                "exists": true,
                "ownerId": null,
                "moodLabel": "steady",
                "note": "库内尚无 owner 状态",
            }));
        }
        return CliRunResult {
            exit_code: 0,
            stdout: "人格库已就绪（schema=v2），库内尚无 owner 状态记录\n".to_owned(),
            stderr: String::new(),
        };
    };
    let now_ms = yino_time::unix_now_ms();
    let stored = store.load_state(&owner).ok().flatten();
    let state_exists = stored.is_some();
    let state = stored.unwrap_or_else(|| PersonaState::baseline(now_ms));
    let decayed_mood = state.decayed_mood_vector(now_ms);
    let decayed_emotion = state.decayed_emotion_vector(now_ms);
    let mood_label = decayed_mood
        .effective_with_fast(decayed_emotion)
        .label()
        .as_token();
    let fatigue = state.decayed_fatigue_level(now_ms);
    let streak = state.effective_failure_streak(now_ms);
    let warmth = state.decayed_warmth_offset(now_ms);
    let counts = store.style_status_counts(&owner).unwrap_or_default();
    let published = store.published_style(&owner).unwrap_or_default();
    if as_json {
        return json_result(&serde_json::json!({
            "schema": "yino-persona-v2",
            "exists": true,
            "ownerId": owner,
            "moodLabel": mood_label,
            "state": state_payload(&state, state_exists, now_ms),
            "style": {
                "published": counts.published,
                "pending": counts.pending,
                "retired": counts.retired,
                "revision": published.revision,
                "entries": published.entries.iter().map(|entry| serde_json::json!({
                    "styleId": entry.style_id,
                    "text": entry.text,
                    "category": entry.category,
                    "scope": entry.scope,
                })).collect::<Vec<_>>(),
            },
        }));
    }
    let mut stdout = format!(
        "人格库：已就绪（schema=yino-persona-v2）\nOwner：{owner}\n心境：{mood_label}（p={}, a={}, d={}）· 情绪（p={}, a={}, d={}）\n疲劳：{} · 连败：{} · 温度偏移：{} · 熟悉度：{}\n习得风格：已发布 {} · 待发布 {} · 已退役 {}（发布版本 {}）\n",
        decayed_mood.p,
        decayed_mood.a,
        decayed_mood.d,
        decayed_emotion.p,
        decayed_emotion.a,
        decayed_emotion.d,
        fatigue.as_token(),
        streak,
        warmth,
        state.familiarity,
        counts.published,
        counts.pending,
        counts.retired,
        published.revision,
    );
    if !state.last_cause.is_empty() {
        stdout.push_str(&format!("最近原因：{}\n", state.last_cause));
    }
    CliRunResult {
        exit_code: 0,
        stdout,
        stderr: String::new(),
    }
}

fn run_reset(
    args: &PersonaResetArgs,
    format: OutputFormat,
    config_path: Option<&Path>,
) -> CliRunResult {
    let reason = args.reason.trim();
    if reason.is_empty() {
        return cli_error("persona reset 必须提供非空 --reason");
    }
    let as_json = format == OutputFormat::Json;
    let store_path = match store_path_for(config_path) {
        Ok(path) => path,
        Err(result) => return result,
    };
    if !store_path.exists() {
        if as_json {
            return json_result(&serde_json::json!({
                "resetApplied": false,
                "message": "人格库尚未创建，无需重置（未建库）",
            }));
        }
        return CliRunResult {
            exit_code: 0,
            stdout: "人格库尚未创建，无需重置（未建库）\n".to_owned(),
            stderr: String::new(),
        };
    }
    let mut store = match PersonaStore::open(&store_path) {
        Ok(store) => store,
        Err(error) => return cli_error(format!("人格库打开失败：{error}")),
    };
    let root = match root_for(config_path) {
        Ok(root) => root,
        Err(result) => return result,
    };
    let Some(owner) = resolve_owner(args.owner.as_deref(), &root, Some(&store)) else {
        return cli_error("无法确定要重置的 owner，请显式传入 --owner");
    };
    let now_ms = yino_time::unix_now_ms();
    let event = PersonaEvent::Reset {
        reason: reason.to_owned(),
        now_ms,
    };
    let key = format!("persona-reset-{owner}-{now_ms}");
    match store.settle(&owner, &event, Audience::Private, &key) {
        Ok(outcome) => {
            let applied = matches!(
                outcome,
                yino_persona::infrastructure::SettlementOutcome::Applied { .. }
            );
            let state = store.load_state(&owner).ok().flatten();
            let mood_label = state
                .as_ref()
                .map_or("steady", |state| state.mood_vector().label().as_token());
            if as_json {
                return json_result(&serde_json::json!({
                    "resetApplied": applied,
                    "ownerId": owner,
                    "moodLabel": mood_label,
                    "state": state.as_ref().map(|s| state_payload(s, true, now_ms)),
                }));
            }
            CliRunResult {
                exit_code: 0,
                stdout: format!(
                    "已将 owner={owner} 的人格状态重置为基线（原因：{reason}，mood={mood_label}）\n"
                ),
                stderr: String::new(),
            }
        }
        Err(error) => cli_error(format!("重置人格状态失败：{error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reset_requires_nonempty_reason_flag() {
        let parsed = <crate::YinoCli as clap::Parser>::try_parse_from(["yino", "persona", "reset"]);
        assert!(parsed.is_err(), "缺少 --reason 必须由 clap 拒绝");
        let empty = run_reset(
            &PersonaResetArgs {
                reason: "   ".to_owned(),
                owner: None,
            },
            OutputFormat::Text,
            None,
        );
        assert_eq!(empty.exit_code, 2);
    }
}

//! 用户级人格上下文：稳定段、动态段、降级与遥测。
//!
//! 稳定段承载人格内核与已发布习得风格，进 session-stable 缓存分段；动态段承载本轮
//! 场景读数，进动态尾部且不参与缓存。任何异常都显式降级，不阻断回合。

use std::{
    path::{Path, PathBuf},
    time::Instant,
};

use yino_agent_runtime::{
    AgentModelMessage, PromptFragment, PromptFragmentMetadata, PromptFragmentPipeline,
};
use yino_persona::{
    PersonaCore, PersonaState, SceneFrame,
    constants::PERSONA_ASSEMBLY_BUDGET_MS,
    domain::{
        Daypart,
        expression_policy::resolve_expression,
        scene_frame::{Audience, Channel},
    },
    infrastructure::{PersonaStore, PublishedStyle, persona_store_path},
    render_dynamic,
};
use yino_session_runtime::first_token_telemetry_enabled;

#[path = "persona_context_cache.rs"]
mod cache;
#[cfg(test)]
use cache::clear_persona_store_cache_for_path;
pub(crate) use cache::with_cached_persona_store;
use cache::{cached_stable, load_state_and_style, remember_stable, stable_message};
#[cfg(test)]
use yino_agent_runtime::{SESSION_STABLE_SOUL_END_MARKER, SESSION_STABLE_SOUL_START_MARKER};

/// 动态段起始标记。
pub(crate) const PERSONA_STATE_START_MARKER: &str = "<persona-state-context>";
/// 动态段结束标记。
pub(crate) const PERSONA_STATE_END_MARKER: &str = "</persona-state-context>";

/// 本轮场景输入。
pub(crate) struct PersonaSceneInput {
    /// 当前渠道。
    pub(crate) channel: Channel,
    /// 当前受众。
    pub(crate) audience: Audience,
    /// 是否存在 Workspace。
    pub(crate) has_workspace: bool,
}

/// 人格上下文装配结果。
pub(crate) struct PersonaContext {
    /// 稳定段消息。
    pub(crate) stable: Option<AgentModelMessage>,
    /// 动态段消息。
    pub(crate) dynamic: Option<AgentModelMessage>,
    /// 降级告警。
    pub(crate) warnings: Vec<String>,
    /// 是否发生降级。
    pub(crate) degraded: bool,
}

impl PersonaContext {
    pub(crate) fn empty() -> Self {
        Self {
            stable: None,
            dynamic: None,
            warnings: Vec::new(),
            degraded: false,
        }
    }
}

/// 读取人格上下文。
///
/// 根目录与 CLI、网关、doctor 保持同一解析口径（`runtime_yino_root_path`）。
///
/// # Errors
///
/// 用户目录无法解析或人设文件不可读时返回中文诊断；文件缺失与内容无效按降级处理，
/// 不返回错误。
pub(crate) fn load_persona_context(
    config_path: &Path,
    input: PersonaSceneInput,
) -> Result<PersonaContext, String> {
    let started = Instant::now();
    let root = yino_config::runtime_yino_root_path(config_path)
        .map_err(|error| format!("无法解析 Yino 运行根目录：{error:?}"))?;
    load_persona_context_from_root(&root, input, started, PERSONA_ASSEMBLY_BUDGET_MS)
}

/// daemon 启动后在后台预热人格库只读连接与状态/风格快照，避开首轮冷开开销。
pub(crate) fn spawn_persona_context_warmup(config_path: PathBuf) {
    let spawned = std::thread::Builder::new()
        .name("yino-persona-warmup".to_owned())
        .spawn(move || warm_persona_context(&config_path));
    if let Err(error) = spawned {
        yino_logger::debug(&format!("persona_context_warmup_spawn_failed: {error}"));
    }
}

/// 解析运行根并预热一次；失败只记调试日志，不影响启动。
fn warm_persona_context(config_path: &Path) {
    let Ok(root) = yino_config::runtime_yino_root_path(config_path) else {
        return;
    };
    warm_persona_cache(&root);
}

/// 预打开只读连接并把状态/已发布风格装入快照缓存；遇到旧版 v1 库时自动备份迁移到 v2。
fn warm_persona_cache(root: &Path) {
    let path = persona_store_path(root);
    if !path.exists() {
        return;
    }
    let started = Instant::now();
    if matches!(
        PersonaStore::open_read_only(&path),
        Err(yino_persona::infrastructure::PersonaStoreError::SchemaMismatch { ref found })
            if found == "yino-persona-v1"
    ) && let Err(error) = PersonaStore::open(&path)
    {
        yino_logger::warning(&format!("persona_context_warm_migrate_failed: {error}"));
    }
    match load_state_and_style(root, Channel::Desktop) {
        Ok(_) => yino_logger::debug(&format!(
            "persona_context_warmed: elapsed_us={}",
            elapsed_us(started)
        )),
        Err(reason) => {
            yino_logger::debug(&format!("persona_context_warm_skipped: {reason}"));
        }
    }
}

/// 在给定装配预算内读取人格上下文。
///
/// `budget_ms` 是显式依赖而非直接读常量：真实装配耗时会随机器负载浮动，调用方
/// （尤其是测试）必须能自行决定本次允许花多久。写死常量会让「有动态段」这类结构
/// 断言退化成「只在空闲机器上成立」，并行门禁下必然翻车。
fn load_persona_context_from_root(
    root: &Path,
    input: PersonaSceneInput,
    started: Instant,
    budget_ms: u64,
) -> Result<PersonaContext, String> {
    let telemetry = first_token_telemetry_enabled();
    let core = PersonaCore::builtin_default();

    let state_started = Instant::now();
    let loaded = load_state_and_style(root, input.channel);
    let state_query_us = elapsed_us(state_started);
    let mut state_warnings = Vec::new();
    // 库不可用或无 owner：沿用同一 (root, owner) 的上一份稳定段；没有可复用的才退回空 styles，不伪造状态。
    let (owner_hint, state, style, cached_stable_msg, state_segments) = match loaded {
        Ok(values) => (
            values.owner,
            values.state,
            values.style,
            values.stable,
            values.segments,
        ),
        Err(reason) => {
            let fallback_owner = crate::runtime_principal_context::load_run_principal(
                root,
                input.channel.as_token(),
            )
            .ok()
            .flatten()
            .map(|principal| principal.owner_id.as_str().to_owned())
            .unwrap_or_default();
            let cached = cached_stable(root, &fallback_owner);
            state_warnings.push(if cached.is_some() {
                format!("人格状态未装配：{reason}（沿用上一份稳定段）")
            } else {
                format!("人格状态未装配：{reason}")
            });
            let stable =
                cached.unwrap_or_else(|| stable_message(&core, &PublishedStyle::default()));
            return Ok(PersonaContext {
                stable,
                dynamic: None,
                warnings: state_warnings,
                degraded: false,
            });
        }
    };

    // 库查询已可能耗尽预算：先判一次，超预算就不再跑策略、直接降级。
    if elapsed_us(started) >= budget_ms.saturating_mul(1_000) {
        let stable = cached_stable_msg.or_else(|| stable_message(&core, &style));
        remember_stable(root, &owner_hint, &style, &stable);
        let stable_bytes = stable.as_ref().map_or(0, |message| message.content.len());
        let total_us = elapsed_us(started);
        log_persona_timing(
            telemetry,
            true,
            budget_ms,
            &PersonaAssemblyTiming {
                state_query_us,
                policy_us: 0,
                total_us,
                stable_bytes,
                dynamic_bytes: 0,
                segments: state_segments,
            },
        );
        let mut context = PersonaContext {
            stable,
            dynamic: None,
            warnings: state_warnings,
            degraded: true,
        };
        context
            .warnings
            .push(format!("人格装配超时（{}ms），本轮降级", total_us / 1_000));
        return Ok(context);
    }

    let policy_started = Instant::now();
    let now_ms = yino_time::unix_now_ms();
    let scene = scene_frame(&input, &state, now_ms);
    let directive = resolve_expression(&core, &state, &scene, now_ms);
    let policy_us = elapsed_us(policy_started);

    let stable = cached_stable_msg.or_else(|| stable_message(&core, &style));
    remember_stable(root, &owner_hint, &style, &stable);
    let stable_len = stable
        .as_ref()
        .map(|message| message.content.len())
        .unwrap_or(0);
    let mut context = PersonaContext {
        stable,
        dynamic: None,
        warnings: state_warnings,
        degraded: false,
    };
    if stable_len > 0 && yino_persona::exceeds_hard_limit_len(stable_len) {
        yino_logger::warning(&format!(
            "persona_context: 人格稳定段超出上限（{stable_len} B），已按不变量优先原则保留"
        ));
    } else if stable_len > 0 && yino_persona::exceeds_soft_limit_len(stable_len) {
        yino_logger::warning(&format!(
            "persona_context: 人格稳定段接近上限（{stable_len} B）"
        ));
    }

    let stable_bytes = context
        .stable
        .as_ref()
        .map_or(0, |message| message.content.len());
    let total_us = elapsed_us(started);
    if total_us >= budget_ms.saturating_mul(1_000) {
        context.degraded = true;
        context
            .warnings
            .push(format!("人格装配超时（{}ms），本轮降级", total_us / 1_000));
    } else {
        context.dynamic = dynamic_message(&directive);
    }
    let dynamic_bytes = context
        .dynamic
        .as_ref()
        .map_or(0, |message| message.content.len());

    log_persona_timing(
        telemetry,
        context.degraded,
        budget_ms,
        &PersonaAssemblyTiming {
            state_query_us,
            policy_us,
            total_us,
            stable_bytes,
            dynamic_bytes,
            segments: state_segments,
        },
    );
    Ok(context)
}

/// 一次状态/风格读取的分段耗时（微秒）。
#[derive(Debug, Default, Clone, Copy)]
pub(super) struct StateLoadSegments {
    /// 只读连接首次打开 + schema 校验；复用缓存连接时为 0。
    connect_us: u64,
    /// 读取本机 owner 身份。
    principal_us: u64,
    /// 查询人格状态。
    state_us: u64,
    /// 查询已发布习得风格。
    style_us: u64,
}

/// 一次装配的分段耗时（微秒），正常结束与超时提前返回共用同一套归因输出。
#[derive(Debug, Default, Clone, Copy)]
struct PersonaAssemblyTiming {
    state_query_us: u64,
    policy_us: u64,
    total_us: u64,
    stable_bytes: usize,
    dynamic_bytes: usize,
    segments: StateLoadSegments,
}

fn log_persona_timing(
    telemetry: bool,
    degraded: bool,
    budget_ms: u64,
    timing: &PersonaAssemblyTiming,
) {
    if telemetry {
        yino_logger::debug(&format!(
            "persona_context_telemetry={{\"state_query_us\":{},\"policy_us\":{},\"total_us\":{},\"stable_bytes\":{},\"dynamic_bytes\":{},\"degraded\":{degraded},\"connect_us\":{},\"principal_us\":{},\"state_us\":{},\"style_us\":{}}}",
            timing.state_query_us,
            timing.policy_us,
            timing.total_us,
            timing.stable_bytes,
            timing.dynamic_bytes,
            timing.segments.connect_us,
            timing.segments.principal_us,
            timing.segments.state_us,
            timing.segments.style_us
        ));
    } else if timing.total_us >= budget_ms.saturating_mul(500) {
        yino_logger::warning(&format!(
            "persona_context_slow: total_us={} budget_ms={budget_ms} state_query_us={} connect_us={} principal_us={} state_us={} style_us={} policy_us={} stable_bytes={} dynamic_bytes={} degraded={degraded}",
            timing.total_us,
            timing.state_query_us,
            timing.segments.connect_us,
            timing.segments.principal_us,
            timing.segments.state_us,
            timing.segments.style_us,
            timing.policy_us,
            timing.stable_bytes,
            timing.dynamic_bytes
        ));
    }
}

pub(super) fn scene_frame(
    input: &PersonaSceneInput,
    state: &PersonaState,
    now_ms: u64,
) -> SceneFrame {
    let offset_minutes = crate::run_commands::local_utc_offset_minutes();
    let daypart = match yino_agent_runtime::hour_bucket_of(now_ms, offset_minutes) {
        yino_agent_runtime::HourBucket::LateNight => Daypart::LateNight,
        yino_agent_runtime::HourBucket::Morning => Daypart::Morning,
        yino_agent_runtime::HourBucket::Afternoon => Daypart::Afternoon,
        yino_agent_runtime::HourBucket::Evening => Daypart::Evening,
    };
    let idle_gap_ms = now_ms.saturating_sub(state.updated_at_ms);
    SceneFrame::new(
        input.channel,
        input.audience,
        daypart,
        input.has_workspace,
        idle_gap_ms,
    )
}

fn dynamic_message(directive: &yino_persona::ExpressionDirective) -> Option<AgentModelMessage> {
    let body = render_dynamic(directive);
    let fragment = DynamicPersonaFragment { content: body };
    let mut pipeline = PromptFragmentPipeline::new();
    pipeline.push_fragment(Box::new(fragment));
    pipeline.into_messages().into_iter().next()
}

fn elapsed_us(started: Instant) -> u64 {
    u64::try_from(started.elapsed().as_micros()).unwrap_or(u64::MAX)
}

#[derive(Debug)]
struct DynamicPersonaFragment {
    content: String,
}

impl PromptFragment for DynamicPersonaFragment {
    fn metadata(&self) -> PromptFragmentMetadata {
        PromptFragmentMetadata::dynamic_developer()
    }

    fn markers(&self) -> (&'static str, &'static str) {
        Self::type_markers()
    }

    fn type_markers() -> (&'static str, &'static str) {
        (PERSONA_STATE_START_MARKER, PERSONA_STATE_END_MARKER)
    }

    fn body(&self) -> String {
        format!("\n{}\n", self.content)
    }
}

#[path = "persona_context_voice.rs"]
mod voice;
pub(crate) use voice::assemble_voice_persona;
pub(crate) use voice::load_voice_persona_tail;

#[cfg(test)]
#[path = "persona_context_tests.rs"]
mod tests;

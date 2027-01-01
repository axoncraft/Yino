//! 语音双脑编排辅助：后台订阅转发、TTS 帧发送、语音信封与会话标识生成。

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::ws::{Message, WebSocket};
use tokio::sync::mpsc as tokio_mpsc;
use yino_domain::DaemonSessionId;

use super::super::gateway_voice_frames::StartRequest;
use super::super::gateway_voice_metrics::VoiceMetrics;
use super::super::gateway_voice_turn::{SpeakFrame, TurnCompletePlan, VoiceTurn};
use super::super::gateway_voice_turn_stream::spawn_turn_subscription_mapped;
use super::super::gateway_voice_worker::VoiceWorker;
use super::{GatewayHttpState, HandoffEvent};
use crate::application::ExternalEventEnvelope;
use crate::infrastructure::gateway_kernel::{GatewayContext, GatewayKernelError};

/// 语音事件的存活上限：超过这个时长的转写不再进入 turn。
const VOICE_EVENT_TTL_MS: u64 = 60_000;

/// 从语音会话请求解析发起端渠道枚举（移动端 `app-*` 走 `App`，其余走 `Desktop`）。
pub(in crate::infrastructure::gateway_http) fn voice_client_channel_kind(
    request: &StartRequest,
) -> yino_client_identity::ClientChannel {
    if request.client_session_id.starts_with("app-") {
        yino_client_identity::ClientChannel::App
    } else {
        yino_client_identity::ClientChannel::Desktop
    }
}

/// 从语音会话请求解析持久化与委派渠道记号（`"app"` 或 `"desktop"`）。
pub(in crate::infrastructure::gateway_http) fn voice_client_channel(
    request: &StartRequest,
) -> &'static str {
    voice_client_channel_kind(request).as_str()
}

/// RAII 工作区语音互斥锁：同工作区同一时刻只允许一路活跃语音会话。
pub(in crate::infrastructure::gateway_http) struct VoiceWorkspaceGuard {
    workspaces: Arc<Mutex<HashSet<String>>>,
    workspace_id: String,
}

impl VoiceWorkspaceGuard {
    /// 尝试占用工作区语音互斥名额；已被占用时返回 `None`。
    pub(in crate::infrastructure::gateway_http) fn try_acquire(
        workspaces: &Arc<Mutex<HashSet<String>>>,
        workspace_id: &str,
    ) -> Option<Self> {
        let mut guard = workspaces
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if !guard.insert(workspace_id.to_owned()) {
            return None;
        }
        Some(Self {
            workspaces: Arc::clone(workspaces),
            workspace_id: workspace_id.to_owned(),
        })
    }
}

impl Drop for VoiceWorkspaceGuard {
    fn drop(&mut self) {
        let mut guard = self
            .workspaces
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.remove(&self.workspace_id);
    }
}

pub(super) fn spawn_handoff_subscription(
    context: GatewayContext,
    workspace_id: String,
    interaction_id: String,
    epoch: u32,
    handoff_tx: tokio_mpsc::Sender<HandoffEvent>,
    stop: Arc<AtomicBool>,
) {
    let iid_for_sub = interaction_id.clone();
    spawn_turn_subscription_mapped(
        context,
        workspace_id,
        iid_for_sub,
        epoch,
        handoff_tx,
        move |signal| HandoffEvent {
            interaction_id: interaction_id.clone(),
            signal,
        },
        stop,
    );
}

pub(in crate::infrastructure::gateway_http) fn send_speaks(
    worker: Option<&Arc<VoiceWorker>>,
    speaks: &[SpeakFrame],
) {
    let Some(worker) = worker else {
        return;
    };
    for speak in speaks {
        worker.speak(
            &speak.turn_id,
            speak.epoch,
            speak.seq,
            &speak.text,
            speak.style.as_deref(),
        );
    }
}

pub(super) fn emit_front_clean_text(
    state: &Arc<GatewayHttpState>,
    voice: &mut VoiceTurn,
    worker: Option<&Arc<VoiceWorker>>,
    session_id: &DaemonSessionId,
    interaction_id: &str,
    accumulated: &mut String,
    piece: &str,
) {
    accumulated.push_str(piece);
    state
        .context
        .emit_voice_front_delta(session_id, interaction_id, piece);
    let speaks = voice.on_assistant_delta(piece);
    send_speaks(worker, &speaks);
}

pub(in crate::infrastructure::gateway_http) fn apply_turn_complete_plan(
    plan: TurnCompletePlan,
    worker: Option<&Arc<VoiceWorker>>,
    subscription: &mut Option<Arc<AtomicBool>>,
) -> Vec<String> {
    send_speaks(worker, &plan.speaks);
    if let Some(stop) = subscription.take() {
        stop.store(true, Ordering::Relaxed);
    }
    if let Some(epoch) = plan.finish_speak_epoch {
        if let Some(worker) = worker {
            worker.finish_speak(epoch);
        }
        return Vec::new();
    }
    plan.stop
        .map(|stop| vec![super::super::gateway_voice_turn::stop_audio_json(&stop)])
        .unwrap_or_default()
}

pub(super) async fn send_json(socket: &mut WebSocket, json: String) {
    let _ = socket.send(Message::Text(json.into())).await;
}

/// 语音转写提交到既有外部事件端口；渠道、车道键与文本入口一致（INV-1/INV-13）。
pub(in crate::infrastructure::gateway_http) fn voice_envelope(
    request: &StartRequest,
    session_id: &DaemonSessionId,
    connection_session_id: &str,
    seq: u32,
    content: &str,
) -> ExternalEventEnvelope {
    let now_ms = system_now_ms();
    let channel = voice_client_channel(request);
    ExternalEventEnvelope {
        client: Some("voice".to_owned()),
        source_channel: channel.to_owned(),
        event_id: format!("voice-{connection_session_id}-{seq}"),
        session_id: Some(session_id.clone()),
        workspace_id: request.workspace_id.clone(),
        observed_at_ms: now_ms,
        expires_at_ms: now_ms.saturating_add(VOICE_EVENT_TTL_MS),
        content: content.to_owned(),
        title: None,
        correlation_key: None,
        reply_channel: channel.to_owned(),
        reply_destination: request.reply_destination.clone(),
        attachments: Vec::new(),
        model: request.model.clone(),
        reasoning_effort: request.reasoning_effort.clone(),
        voice: true,
        client_location: request.client_location.clone(),
    }
}

/// 网关拒绝原因的中文稳定说法；不把内部错误原文透给客户端。
pub(in crate::infrastructure::gateway_http) fn reject_reason(
    error: &GatewayKernelError,
) -> &'static str {
    match error {
        GatewayKernelError::Ingress(_) | GatewayKernelError::IngressRejected { .. } => {
            "事件被网关拒绝"
        }
        GatewayKernelError::NotFound(_) => "目标不存在",
        GatewayKernelError::InvalidQuery(_) => "请求参数不合法",
        GatewayKernelError::Preparation(_) => "事件预处理失败",
        GatewayKernelError::InvalidLifecycle(_) => "网关正在停止",
        GatewayKernelError::ConnectionLimitReached(_) => "网关繁忙",
        GatewayKernelError::Adapter { .. }
        | GatewayKernelError::DuplicateAdapter(_)
        | GatewayKernelError::EmptyAdapterId => "网关内部错误",
    }
}

pub(in crate::infrastructure::gateway_http) fn new_session_id() -> String {
    static NEXT_WS_SESSION_SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = NEXT_WS_SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    format!("ws-{nanos}-{seq}")
}

/// 后台收口语音前脑轮次的输入参数。
pub(super) struct CompleteFrontTurnInput {
    pub(super) context: GatewayContext,
    pub(super) session_id: DaemonSessionId,
    pub(super) interaction_id: String,
    pub(super) final_text: String,
    pub(super) settle_brain: Option<Arc<dyn super::super::voice_front_brain::VoiceFrontBrain>>,
    pub(super) client_channel: yino_client_identity::ClientChannel,
    pub(super) disclosure: yino_domain::DisclosurePolicy,
    pub(super) succeeded: bool,
    pub(super) voice_style_applied: bool,
    pub(super) voice_style_broken_mid_turn: bool,
    pub(super) memory_touch_card_uri: Option<String>,
}

/// 在后台线程收口语音前脑轮次，并异步非阻塞回调人格结算（不拖住 TTS 末句下发）。
pub(super) fn spawn_complete_voice_front_turn(
    input: CompleteFrontTurnInput,
) -> tokio::task::JoinHandle<Result<(), GatewayKernelError>> {
    let settle_brain = input.settle_brain;
    let settlement = super::super::voice_front_brain::VoiceFrontTurnSettlement {
        session_id: input.session_id.as_str().to_owned(),
        interaction_id: input.interaction_id.clone(),
        client_channel: input.client_channel,
        disclosure: input.disclosure,
        succeeded: input.succeeded,
        voice_style_applied: input.voice_style_applied,
        voice_style_broken_mid_turn: input.voice_style_broken_mid_turn,
        memory_touch_card_uri: input.memory_touch_card_uri,
    };
    tokio::task::spawn_blocking(move || {
        let res = input.context.complete_voice_front_turn(
            &input.session_id,
            &input.interaction_id,
            &input.final_text,
        );
        if let Some(brain) = settle_brain {
            tokio::task::spawn_blocking(move || {
                brain.on_front_turn_settled(settlement);
            });
        }
        res
    })
}

/// 在后台线程打开语音前脑气泡并只读装配本轮人格动态上下文。
pub(super) fn spawn_open_voice_front_turn(
    context: GatewayContext,
    open_sid: DaemonSessionId,
    workspace_id: String,
    reply_destination: String,
    timeline_user_text: String,
    open_brain: Arc<dyn super::super::voice_front_brain::VoiceFrontBrain>,
    is_announcement: bool,
    client_channel: yino_client_identity::ClientChannel,
    disclosure: yino_domain::DisclosurePolicy,
    open_utterance: String,
) -> tokio::task::JoinHandle<
    Result<
        (
            String,
            super::super::voice_front_brain::VoicePersonaTurnContext,
        ),
        GatewayKernelError,
    >,
> {
    tokio::task::spawn_blocking(move || {
        let iid = context.open_voice_front_turn(
            &open_sid,
            &workspace_id,
            &reply_destination,
            &timeline_user_text,
        )?;
        let persona_ctx = if is_announcement {
            super::super::voice_front_brain::VoicePersonaTurnContext::default()
        } else {
            open_brain.prepare_persona_context(client_channel, disclosure, &open_utterance)
        };
        Ok((iid, persona_ctx))
    })
}

/// 构造单轮前脑请求与活跃轮次跟踪状态的输入参数。
pub(super) struct FrontTurnBuildInput {
    pub(super) epoch: u32,
    pub(super) interaction_id: String,
    pub(super) session_id: DaemonSessionId,
    pub(super) front_session_id: String,
    pub(super) prompt_text: String,
    pub(super) is_announcement: bool,
    pub(super) active_tone_tags: Vec<String>,
    pub(super) client_channel: yino_client_identity::ClientChannel,
    pub(super) disclosure: yino_domain::DisclosurePolicy,
    pub(super) persona_ctx: super::super::voice_front_brain::VoicePersonaTurnContext,
    pub(super) workspace_terms: Vec<String>,
    pub(super) checkpoint: Option<String>,
    pub(super) history: Vec<super::super::voice_front_brain::FrontBrainMessage>,
    pub(super) active_handoffs: Vec<super::super::voice_front_brain::FrontBrainHandoffSnapshot>,
    pub(super) budget_warning: Option<String>,
    pub(super) cancel: Arc<AtomicBool>,
}

/// 构造单轮前脑请求与活跃轮次跟踪状态（保持主编排文件精简）。
pub(super) fn build_front_turn_pair(
    input: FrontTurnBuildInput,
) -> (
    super::super::voice_front_brain::FrontBrainRequest,
    super::ActiveFrontTurn,
) {
    let active_turn = super::ActiveFrontTurn {
        epoch: input.epoch,
        interaction_id: input.interaction_id,
        session_id: input.session_id,
        utterance: input.prompt_text.clone(),
        accumulated: String::new(),
        cancel: Arc::clone(&input.cancel),
        is_announcement: input.is_announcement,
        tone_tags: input.active_tone_tags.clone(),
        tone_parser: super::StreamingToneParser::with_tone_tags(&input.active_tone_tags),
        prompt_leak: false,
        client_channel: input.client_channel,
        disclosure: input.disclosure,
        memory_touch_card_uri: input.persona_ctx.memory_touch_card_uri,
    };
    let front_request = super::super::voice_front_brain::FrontBrainRequest {
        session_id: input.front_session_id,
        workspace_terms: input.workspace_terms,
        persona_instructions: String::new(),
        disclosure: input.disclosure,
        // 显式写入 Some("") 表示本轮已跳过（如播报轮）或已完成只读预装配但为空，
        // 避免 stream_turn 误掉入 or_else 二次装配并触发共同记忆轻触冷却。
        persona_tail_context: Some(input.persona_ctx.persona_tail.unwrap_or_default()),
        tone_tags: input.active_tone_tags,
        checkpoint: input.checkpoint,
        history: input.history,
        active_handoffs: input.active_handoffs,
        budget_warning: input.budget_warning,
        user_utterance: input.prompt_text,
        client_channel: input.client_channel,
        cancel: input.cancel,
    };
    (front_request, active_turn)
}

/// 在独立线程运行前脑流式回合，并在捕获 panic 时回传中文错误。
pub(super) fn spawn_front_brain_thread(
    front_brain: Arc<dyn super::super::voice_front_brain::VoiceFrontBrain>,
    mut front_request: super::super::voice_front_brain::FrontBrainRequest,
    persona_instructions: String,
    tx: tokio_mpsc::UnboundedSender<super::FrontBrainEvent>,
    epoch: u32,
) {
    std::thread::spawn(move || {
        front_request.persona_instructions = persona_instructions;
        let delta_tx = tx.clone();
        let result = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            front_brain.stream_turn(
                front_request,
                Box::new(move |delta| {
                    let _ = delta_tx.send(super::FrontBrainEvent::Delta {
                        epoch,
                        text: delta.to_owned(),
                    });
                }),
            )
        })) {
            Ok(outcome) => outcome,
            Err(_) => {
                yino_logger::error("语音前脑线程发生未捕获异常");
                Err("语音前脑内部异常".to_owned())
            }
        };
        let _ = tx.send(super::FrontBrainEvent::Finished { epoch, result });
    });
}

/// 在独立后台线程预热前脑模型连接与静态前缀（与语音 worker 预热并行）。
pub(in crate::infrastructure::gateway_http) fn spawn_front_brain_prewarm(
    state: &Arc<GatewayHttpState>,
    metrics: &Arc<VoiceMetrics>,
    client_channel: yino_client_identity::ClientChannel,
) {
    let Some(front_brain) = state.voice_front_brain.as_ref().map(Arc::clone) else {
        return;
    };
    let runtime = state.voice_runtime.snapshot();
    metrics.record_front_brain_prewarm();
    std::thread::spawn(move || {
        let persona = runtime.persona_instructions();
        let tone_tags = runtime.default_tone_tags().to_vec();
        front_brain.prewarm_for_channel(client_channel, &persona, &tone_tags);
    });
}

fn system_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| {
            u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
        })
}

/// 将 `yino-persona` 表达指令投影为 `yino-voice` 只读快照视图（群聊强制中性脱敏）。
#[cfg_attr(not(test), expect(dead_code))]
pub(in crate::infrastructure::gateway_http) fn project_voice_persona_snapshot(
    directive: &yino_persona::ExpressionDirective,
    user_affect: yino_persona::domain::persona_state::UserAffect,
) -> yino_voice::PersonaSnapshot {
    use yino_persona::domain::{
        persona_state::UserAffect as Pa,
        scene_frame::PersonaMode as Pm,
        voice::{HumorLevel as Ph, Verbosity as Pv},
    };
    use yino_voice::{
        HumorLevel as Vh, PersonaMode as Vm, PersonaSnapshot, UserAffect as Va, Verbosity as Vv,
        domain::snapshot::{PersonaDirective, PersonaStateView},
    };
    let is_group = directive.mode == Pm::Group;
    PersonaSnapshot {
        directive: PersonaDirective {
            mode: match directive.mode {
                Pm::Focus => Vm::Focus,
                Pm::Incident => Vm::Incident,
                Pm::Group => Vm::Group,
                Pm::Casual => Vm::Casual,
            },
            warmth: directive.voice.warmth,
            formality: directive.voice.formality,
            humor: match directive.voice.humor {
                Ph::Off => Vh::Off,
                Ph::Subtle => Vh::Subtle,
                Ph::Playful => Vh::Playful,
            },
            verbosity: match directive.voice.verbosity {
                Pv::Minimal => Vv::Minimal,
                Pv::Concise => Vv::Concise,
                Pv::Detailed => Vv::Detailed,
            },
            cause: if is_group {
                "群聊场景".to_owned()
            } else {
                directive.cause.clone()
            },
            guard: if is_group {
                Some("回归基线".to_owned())
            } else {
                directive.guard.clone()
            },
        },
        state: PersonaStateView {
            user_affect: if is_group {
                Va::Unknown
            } else {
                match user_affect {
                    Pa::Neutral => Va::Neutral,
                    Pa::Positive => Va::Positive,
                    Pa::Frustrated => Va::Frustrated,
                    Pa::Urgent => Va::Urgent,
                    Pa::Unknown => Va::Unknown,
                }
            },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::{
        StartRequest, project_voice_persona_snapshot, voice_client_channel,
        voice_client_channel_kind, voice_envelope,
    };
    use yino_client_identity::ClientChannel;
    use yino_domain::DaemonSessionId;

    fn sample_request(client_session_id: &str) -> StartRequest {
        StartRequest {
            client_session_id: client_session_id.to_owned(),
            workspace_id: "ws-voice".to_owned(),
            reply_destination: "dest-voice".to_owned(),
            session_id: "sess-voice".to_owned(),
            lang: "zh-CN".to_owned(),
            tts: false,
            submit: true,
            model: None,
            reasoning_effort: None,
            client_location: None,
        }
    }

    #[test]
    fn voice_helpers_derive_client_channel_from_session_prefix() {
        let session_id = DaemonSessionId::new("01J8Z0000000000000000000V1").expect("合法会话 ID");

        let app_req = sample_request("app-123");
        assert_eq!(voice_client_channel_kind(&app_req), ClientChannel::App);
        assert_eq!(voice_client_channel(&app_req), "app");
        let app_env = voice_envelope(&app_req, &session_id, "conn-app", 1, "你好");
        assert_eq!(app_env.source_channel, "app");
        assert_eq!(app_env.reply_channel, "app");
        assert_eq!(app_env.client.as_deref(), Some("voice"));
        assert!(app_env.voice);

        let desktop_req = sample_request("desktop-123");
        assert_eq!(
            voice_client_channel_kind(&desktop_req),
            ClientChannel::Desktop
        );
        assert_eq!(voice_client_channel(&desktop_req), "desktop");
        let desktop_env = voice_envelope(&desktop_req, &session_id, "conn-desktop", 2, "测试");
        assert_eq!(desktop_env.source_channel, "desktop");
        assert_eq!(desktop_env.reply_channel, "desktop");
        assert_eq!(desktop_env.client.as_deref(), Some("voice"));
        assert!(desktop_env.voice);
    }

    #[test]
    fn project_voice_persona_snapshot_desensitizes_group_mode() {
        let group = yino_persona::ExpressionDirective {
            mode: yino_persona::domain::scene_frame::PersonaMode::Group,
            voice: yino_persona::domain::voice::Voice::new(
                40,
                80,
                yino_persona::domain::voice::HumorLevel::Off,
                yino_persona::domain::voice::Verbosity::Concise,
            ),
            cause: "用户连续受挫".to_owned(),
            guard: Some("私聊漂移原文".to_owned()),
            stance: "客观中立，简洁专业回应".to_owned(),
            tone_hint: "neutral",
        };
        let snap = project_voice_persona_snapshot(
            &group,
            yino_persona::domain::persona_state::UserAffect::Frustrated,
        );
        assert!(snap.is_group());
        assert_eq!(snap.directive.cause, "群聊场景");
        assert_eq!(snap.directive.guard.as_deref(), Some("回归基线"));
        assert_eq!(snap.state.user_affect, yino_voice::UserAffect::Unknown);
    }
}

//! 治理载荷中的身份、场景帧快照与轮后人格结算编排。

use super::{
    RunAgentIdentity, run_post_run_governance_worker::DurableGovernancePayload,
    run_self_iteration_subagent::PostRunSelfIterationReport,
};

/// 由载荷里的身份记号还原执行身份；缺失时保守按主代理私有处理。
pub(super) fn payload_agent_identity(agent_identity: Option<&str>) -> RunAgentIdentity {
    match agent_identity {
        Some("primary_workspace") => RunAgentIdentity::PrimaryWorkspace,
        _ => RunAgentIdentity::PrimaryPrivate,
    }
}

/// 执行身份记号：私聊即主代理私有身份，其余按主代理受限身份处理。
pub(super) fn agent_identity_token(disclosure: yino_domain::DisclosurePolicy) -> String {
    if disclosure == yino_domain::DisclosurePolicy::PrivateOnly {
        "primary_private".to_owned()
    } else {
        "primary_workspace".to_owned()
    }
}

/// 渠道记号，与人格场景帧的取值保持一致。
pub(super) fn client_channel_token(channel: yino_client_identity::ClientChannel) -> &'static str {
    match channel {
        yino_client_identity::ClientChannel::Tui => "tui",
        yino_client_identity::ClientChannel::Desktop => "desktop",
        yino_client_identity::ClientChannel::App => "app",
        // 人格场景中后台驱动的入口按命令行处理，轮次来源由 origin_channel 承担。
        yino_client_identity::ClientChannel::Cli
        | yino_client_identity::ClientChannel::Webhook
        | yino_client_identity::ClientChannel::Cron
        | yino_client_identity::ClientChannel::Goal => "cli",
    }
}

/// 轮前场景帧快照：只记录轮前已经确定的事实，不引入模型推断。
pub(super) fn persona_scene_snapshot(request: &super::RunRequest) -> serde_json::Value {
    let offset = super::run_post_run_artifacts::local_utc_offset_minutes();
    let daypart = match yino_agent_runtime::hour_bucket_of(yino_time::unix_now_ms(), offset) {
        yino_agent_runtime::HourBucket::LateNight => "late_night",
        yino_agent_runtime::HourBucket::Morning => "morning",
        yino_agent_runtime::HourBucket::Afternoon => "afternoon",
        yino_agent_runtime::HourBucket::Evening => "evening",
    };
    serde_json::json!({
        "channel": client_channel_token(request.client_channel),
        "audience": super::run_agent_identity::persona_audience(
            request.goal_transport_context.as_ref(),
            request.goal_disclosure_policy,
        )
        .as_token(),
        "daypart": daypart,
        "hasWorkspace": request.startup.workspace_root.is_some(),
    })
}

/// 按严格顺序执行风格采集、人格结算与情绪轨迹回写。
///
/// `append_turn_affect` 必须在 `settle_persona_turn` 之后执行，确保
/// `fallback_affect` 读到的是「上一轮之前」的真实历史情绪序列。
/// 风格采集与人格结算复用同一个 `PersonaStore` 连接，避免每轮双开连接。
pub(super) fn settle_governance_persona(
    payload: &DurableGovernancePayload,
    self_iteration: &PostRunSelfIterationReport,
    turn_trace: &mut yino_agent_runtime::TurnTrace,
) {
    let assessment = self_iteration.semantic_assessment.as_ref();
    let disclosure = payload.disclosure_or_workspace();
    let scene_audience = payload.scene_audience();
    if !super::run_persona_settlement::persona_write_allowed(disclosure, scene_audience) {
        yino_logger::debug("persona_settlement: 非私聊轮只读，跳过结算与发布");
        super::run_post_run_artifacts::append_turn_affect(
            turn_trace,
            assessment.and_then(|item| item.user_affect.as_deref()),
        );
        return;
    }
    let Ok(root) = super::run_session_store::resolved_yino_root(&payload.config_path) else {
        yino_logger::warning("persona_settlement: 无法解析 Yino 根目录");
        return;
    };
    // 人格结算属于 owner 级写路径：缺失 identity/owner.json 时按安装器合同补齐（同 Personal Memory 首写）。
    let owner = match crate::runtime_principal_context::load_or_provision_owner_id(&root) {
        Ok(owner_id) => owner_id.as_str().to_owned(),
        Err(error) => {
            yino_logger::warning(&format!(
                "persona_settlement: 本机 owner 身份不可用：{error}"
            ));
            return;
        }
    };
    let path = yino_persona::infrastructure::persona_store_path(&root);
    let mut store = match yino_persona::infrastructure::PersonaStore::open(&path) {
        Ok(store) => store,
        Err(error) => {
            yino_logger::warning(&format!("persona_settlement: 人格库不可用：{error}"));
            return;
        }
    };
    let style_outcome = super::run_persona_settlement::capture_style_candidate_with_store(
        &owner,
        &mut store,
        assessment,
        self_iteration.user_message_ref.as_deref(),
    );
    super::run_persona_settlement::settle_persona_turn_with_store(
        &super::run_persona_settlement::PersonaSettlementInput {
            config_path: &payload.config_path,
            session_id: payload.session_id(),
            assistant_part_id: payload.assistant_part_id(),
            disclosure,
            final_status: yino_persona::TurnFinalStatus::Completed,
            user_affect: assessment.and_then(|item| item.user_affect.as_deref()),
            user_fatigue: assessment.and_then(|item| item.user_fatigue.as_deref()),
            persona_drift_bp: assessment.and_then(|item| item.persona_drift_bp),
            drift_reason: assessment.and_then(|item| item.drift_reason.as_deref()),
            scene_audience,
            signals: Some(&turn_trace.signals),
            style_outcome,
            voice_style_applied: None,
            voice_style_broken_mid_turn: None,
            memory_touch_card_uri: None,
        },
        &owner,
        &mut store,
    );
    // 评估出的用户状态在结算完成后再回写轨迹，避免本轮状态污染 fallback_affect 窗口。
    super::run_post_run_artifacts::append_turn_affect(
        turn_trace,
        assessment.and_then(|item| item.user_affect.as_deref()),
    );
}

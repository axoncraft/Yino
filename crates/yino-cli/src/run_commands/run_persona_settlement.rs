//! 轮后人格结算：把一轮的终态写回人格库。
//!
//! 结算键为 `settle:{session}:{part}:{status}`：同一轮同一终态重放不会重复生效。

use std::path::Path;

use yino_domain::DisclosurePolicy;
use yino_persona::{
    PersonaEvent, TurnFinalStatus, TurnSettledInput, UserAffect,
    domain::scene_frame::Audience,
    infrastructure::{PersonaStore, SettlementOutcome, persona_store_path},
};

/// 一轮的结算输入。
pub(crate) struct PersonaSettlementInput<'a> {
    /// Yino 配置文件路径，用于解析运行根。
    pub(crate) config_path: &'a Path,
    /// 会话标识。
    pub(crate) session_id: &'a str,
    /// 助手消息片段标识。
    pub(crate) assistant_part_id: &'a str,
    /// 本轮受众信任域。
    pub(crate) disclosure: DisclosurePolicy,
    /// 本轮终态。
    pub(crate) final_status: TurnFinalStatus,
    /// 评估器推断出的用户状态。
    pub(crate) user_affect: Option<&'a str>,
    /// 评估器推断出的用户疲劳度。
    pub(crate) user_fatigue: Option<&'a str>,
    /// 表达漂移程度。
    pub(crate) persona_drift_bp: Option<u16>,
    /// 漂移原因。
    pub(crate) drift_reason: Option<&'a str>,
    /// 轮前场景帧记录的受众记号；存在时以其为准。
    pub(crate) scene_audience: Option<&'a str>,
    /// 本轮零模型客观信号；规则层开关关闭或未采集时为空。
    pub(crate) signals: Option<&'a yino_agent_runtime::ExplicitSignals>,
    /// 本轮风格候选处理结果（inserted / merged / skipped）。
    pub(crate) style_outcome: Option<&'a str>,
    /// 本轮语音是否应用了非中性风格提示。
    pub(crate) voice_style_applied: Option<bool>,
    /// 本轮语音是否在句中失败导致风格中断。
    pub(crate) voice_style_broken_mid_turn: Option<bool>,
    /// 本轮触发共同记忆轻触的卡片 URI。
    pub(crate) memory_touch_card_uri: Option<&'a str>,
}

/// 评估器缺席时的客观兜底：模型不给情绪判定时，用连续受挫与连续失败补齐。
///
/// 没有这一层，评估器一次不回就跑在 `Unknown` 上，语气永远不会因用户受挫而收敛。
fn fallback_affect(
    model: Option<UserAffect>,
    signals: Option<&yino_agent_runtime::ExplicitSignals>,
) -> UserAffect {
    if let Some(affect) = model
        && !matches!(affect, UserAffect::Unknown)
    {
        return affect;
    }
    let Some(signals) = signals else {
        return UserAffect::Unknown;
    };
    let tail_frustrated = signals
        .affect_sequence
        .iter()
        .rev()
        .take(2)
        // 统一走 `UserAffect::parse`：与评估器、轨迹序列共用同一套记号，
        // 记号一旦漂移，这条链路和上层判定会一起暴露，而不是只坏在这里。
        .filter(|label| matches!(UserAffect::parse(label.trim()), UserAffect::Frustrated))
        .count()
        >= 2;
    if tail_frustrated || signals.failure_streak >= 2 {
        return UserAffect::Frustrated;
    }
    UserAffect::Unknown
}

/// 结算一轮的人格状态；任何失败只记日志，不影响治理任务结论。
pub(crate) fn settle_persona_turn(input: &PersonaSettlementInput<'_>) {
    let Ok(root) = super::run_session_store::resolved_yino_root(input.config_path) else {
        yino_logger::warning("persona_settlement: 无法解析 Yino 根目录");
        return;
    };
    // 群聊轮只读：既不写状态也不发布风格。轮前场景帧优先于披露策略。
    if !persona_write_allowed(input.disclosure, input.scene_audience) {
        yino_logger::debug("persona_settlement: 非私聊轮只读，跳过结算与发布");
        return;
    }
    // 私聊结算写路径按安装器合同补齐缺失的 owner.json，保证非安装器全新环境从第 1 轮起即可结算。
    let owner = match crate::runtime_principal_context::load_or_provision_owner_id(&root) {
        Ok(owner_id) => owner_id.as_str().to_owned(),
        Err(error) => {
            yino_logger::warning(&format!(
                "persona_settlement: 本机 owner 身份不可用：{error}"
            ));
            return;
        }
    };
    let path = persona_store_path(&root);
    let mut store = match PersonaStore::open(&path) {
        Ok(store) => store,
        Err(error) => {
            yino_logger::warning(&format!("persona_settlement: 人格库不可用：{error}"));
            return;
        }
    };
    settle_persona_turn_with_store(input, &owner, &mut store);
}

pub(super) fn settle_persona_turn_with_store(
    input: &PersonaSettlementInput<'_>,
    owner: &str,
    store: &mut PersonaStore,
) {
    // 规则层只补评估器没给的那部分：有模型判定时一律以模型为准，
    // 单开关关闭后这里退化成 `None`，行为与改动前完全一致。
    let rule_advice = rule_advice_for(input.signals);
    if let Some(advice) = rule_advice.as_ref() {
        yino_logger::debug(&format!(
            "persona_settlement: 规则层建议 精力={:?} 原因={}",
            advice.fatigue, advice.cause
        ));
    }
    // 客观保真仲裁：规则层判定 Heavy 时不得被模型 Normal/Low/None 降级；
    // 规则层判定 Light 且模型给出习惯性 Normal 时保留 Light。
    let model_fatigue = input
        .user_fatigue
        .and_then(yino_persona::FatigueLevel::parse);
    let rule_fatigue_level = rule_fatigue(rule_advice.as_ref());
    let (resolved_fatigue, fatigue_arbiter_rule) =
        resolve_fatigue(model_fatigue, rule_fatigue_level);
    let event = PersonaEvent::TurnSettled(TurnSettledInput {
        final_status: input.final_status,
        user_affect: fallback_affect(input.user_affect.map(UserAffect::parse), input.signals),
        fatigue_level: resolved_fatigue,
        persona_drift_bp: input.persona_drift_bp.unwrap_or(0),
        drift_reason: input.drift_reason.map(ToOwned::to_owned),
        now_ms: yino_time::unix_now_ms(),
        observed_failure_streak: rule_advice
            .as_ref()
            .and(input.signals)
            .and_then(|signals| u8::try_from(signals.failure_streak).ok()),
        rule_cause: rule_advice.as_ref().map(|advice| advice.cause.clone()),
    });
    let idempotency_key = settlement_idempotency_key(
        input.session_id,
        input.assistant_part_id,
        input.final_status,
    );
    // 先结算再登记遥测：直接复用 Applied 返回的 state，避免二次 load_state。
    let (settlement, latest_state) =
        match store.settle(owner, &event, Audience::Private, &idempotency_key) {
            Ok(SettlementOutcome::Applied { state, cause }) => {
                yino_logger::debug(&format!(
                    "persona_settlement: Applied rev={} cause={cause}",
                    state.revision
                ));
                ("applied", Some(state))
            }
            Ok(SettlementOutcome::AlreadyApplied) => {
                yino_logger::debug("persona_settlement: AlreadyApplied");
                ("alreadyApplied", store.load_state(owner).ok().flatten())
            }
            Ok(SettlementOutcome::Unchanged) => {
                yino_logger::debug("persona_settlement: Unchanged");
                ("unchanged", store.load_state(owner).ok().flatten())
            }
            Err(error) => {
                yino_logger::warning(&format!("persona_settlement: {error}"));
                ("failed", store.load_state(owner).ok().flatten())
            }
        };
    crate::runtime_affect_metrics::record(
        input.config_path,
        crate::runtime_affect_metrics::AffectSample {
            sampled_at_ms: crate::runtime_affect_metrics::current_ms(),
            pid: std::process::id(),
            final_status: final_status_label(input.final_status).to_owned(),
            settlement: settlement.to_owned(),
            affect_label: input.user_affect.unwrap_or_default().to_owned(),
            fatigue_label: input.user_fatigue.unwrap_or_default().to_owned(),
            affect_sequence_len: u32::try_from(
                input
                    .signals
                    .map_or(0, |signals| signals.affect_sequence.len()),
            )
            .unwrap_or(u32::MAX),
            affect_sequence_tail: crate::runtime_affect_metrics::sequence_tail(
                input
                    .signals
                    .map(|signals| signals.affect_sequence.as_slice()),
            ),
            rule_fatigue: rule_advice
                .as_ref()
                .map(|advice| fatigue_label(advice.fatigue).to_owned())
                .unwrap_or_default(),
            rule_fatigue_original: rule_advice
                .as_ref()
                .map(|advice| fatigue_label(advice.fatigue).to_owned())
                .unwrap_or_default(),
            fatigue_arbiter_rule: fatigue_arbiter_rule.to_owned(),
            rule_cause: rule_advice
                .as_ref()
                .map(|advice| advice.cause.clone())
                .unwrap_or_default(),
            resolved_fatigue: resolved_fatigue
                .map(|level| level.as_token().to_owned())
                .unwrap_or_default(),
            resolved_from_model: fatigue_arbiter_rule == "model_used",
            persona_drift_bp: input.persona_drift_bp.unwrap_or(0),
            mood_label: latest_state.as_ref().map_or_else(String::new, |state| {
                state.mood_vector().label().as_token().to_owned()
            }),
            mood_p: latest_state.as_ref().map_or(0, |state| state.mood_p),
            mood_a: latest_state.as_ref().map_or(0, |state| state.mood_a),
            mood_d: latest_state.as_ref().map_or(0, |state| state.mood_d),
            emotion_p: latest_state.as_ref().map_or(0, |state| state.emotion_p),
            emotion_a: latest_state.as_ref().map_or(0, |state| state.emotion_a),
            emotion_d: latest_state.as_ref().map_or(0, |state| state.emotion_d),
            warmth_offset: latest_state.as_ref().map_or(0, |state| state.warmth_offset),
            familiarity: latest_state.as_ref().map_or(0, |state| state.familiarity),
            failure_streak: latest_state
                .as_ref()
                .map_or(0, |state| state.failure_streak),
            drift_reason: latest_state
                .as_ref()
                .and_then(|state| state.drift_guard.clone()),
            style_outcome: input.style_outcome.map(ToOwned::to_owned),
            voice_style_applied: input.voice_style_applied,
            voice_style_broken_mid_turn: input.voice_style_broken_mid_turn,
            memory_touch_card_uri: input.memory_touch_card_uri.map(ToOwned::to_owned),
        },
    );
    // 发布受 24 小时限频保护：窗口内只读预检直接返回 None，不会额外抢写锁。
    match store.publish_style_if_due(owner, yino_time::unix_now_ms()) {
        Ok(Some(revision)) => yino_logger::debug(&format!(
            "persona_settlement: 习得风格已发布，revision={revision}"
        )),
        Ok(None) => {}
        Err(error) => yino_logger::warning(&format!("persona_settlement: 发布失败：{error}")),
    }
}

/// 记录评估器给出的表达风格候选；只接受 `style` 候选且要求有证据引用。
///
/// 返回 `"inserted"` / `"merged"` / `"skipped"`，非风格候选返回 `None`。
#[cfg(test)]
pub(super) fn capture_style_candidate(
    config_path: &Path,
    disclosure: DisclosurePolicy,
    scene_audience: Option<&str>,
    channel: &str,
    assessment: Option<&yino_agent_runtime::SemanticSalienceAssessment>,
    user_message_ref: Option<&str>,
) -> Option<&'static str> {
    let assessment = assessment?;
    if !persona_write_allowed(disclosure, scene_audience) {
        return None;
    }
    if !assessment
        .candidate_types
        .contains(&yino_agent_runtime::SemanticMemoryCandidateType::Style)
    {
        return None;
    }
    if assessment.style_candidate.is_none() {
        return Some("skipped");
    }
    let Some(evidence_ref) = select_user_evidence(&assessment.evidence_refs, user_message_ref)
    else {
        return Some("skipped");
    };
    let Ok(root) = super::run_session_store::resolved_yino_root(config_path) else {
        return Some("skipped");
    };
    let owner = crate::runtime_principal_context::load_run_principal(&root, channel)
        .ok()
        .flatten()
        .map(|principal| principal.owner_id.as_str().to_owned());
    let Some(owner) = owner else {
        return Some("skipped");
    };
    let Ok(mut store) = PersonaStore::open(&persona_store_path(&root)) else {
        return Some("skipped");
    };
    capture_style_candidate_with_store(&owner, &mut store, Some(assessment), Some(evidence_ref))
}

pub(super) fn capture_style_candidate_with_store(
    owner: &str,
    store: &mut PersonaStore,
    assessment: Option<&yino_agent_runtime::SemanticSalienceAssessment>,
    user_message_ref: Option<&str>,
) -> Option<&'static str> {
    let assessment = assessment?;
    if !assessment
        .candidate_types
        .contains(&yino_agent_runtime::SemanticMemoryCandidateType::Style)
    {
        return None;
    }
    let Some(candidate) = assessment.style_candidate.as_deref() else {
        yino_logger::debug("persona_settlement: style 候选缺少 styleCandidate，忽略");
        return Some("skipped");
    };
    let Some(evidence_ref) = select_user_evidence(&assessment.evidence_refs, user_message_ref)
    else {
        yino_logger::debug("persona_settlement: style 候选未引用本轮用户消息，忽略");
        return Some("skipped");
    };
    let invariants = yino_persona::PersonaCore::builtin_default().invariants;
    let Ok(text) = yino_persona::application::style_candidate::validate_style_candidate(
        candidate,
        &invariants,
    ) else {
        yino_logger::debug("persona_settlement: 风格候选未通过校验，丢弃");
        return Some("skipped");
    };
    let slot_hint =
        assessment
            .style_meta
            .as_ref()
            .map(|meta| yino_persona::domain::style_slot::StyleMeta {
                category: meta.category.clone(),
                scope: meta.scope.clone(),
                polarity: meta.polarity.clone(),
            });
    match store.add_pending_style_with_slot(
        owner,
        &text,
        evidence_ref,
        slot_hint.as_ref(),
        yino_time::unix_now_ms(),
    ) {
        Ok(true) => {
            yino_logger::debug("persona_settlement: 已记录待发布风格");
            Some("inserted")
        }
        Ok(false) => Some("merged"),
        Err(error) => {
            yino_logger::warning(&format!("persona_settlement: 记录风格失败：{error}"));
            Some("skipped")
        }
    }
}

/// 结算幂等键：同一轮同一终态重放必须命中同一条记录。
pub(super) fn settlement_idempotency_key(
    session_id: &str,
    assistant_part_id: &str,
    final_status: TurnFinalStatus,
) -> String {
    format!("settle:{session_id}:{assistant_part_id}:{final_status:?}")
}

/// 本轮是否允许写人格状态与习得风格。
///
/// 群聊只读：轮前场景帧记为 group，或披露边界不是私聊，都不写。
pub(crate) fn persona_write_allowed(
    disclosure: DisclosurePolicy,
    scene_audience: Option<&str>,
) -> bool {
    disclosure == DisclosurePolicy::PrivateOnly && scene_audience != Some("group")
}

/// 在评估证据里挑出引用本轮用户消息的那一条。
pub(super) fn select_user_evidence<'a>(
    evidence_refs: &'a [String],
    user_message_ref: Option<&str>,
) -> Option<&'a String> {
    let expected = user_message_ref?;
    evidence_refs
        .iter()
        .find(|reference| reference.as_str() == expected)
}

/// 规则层开关决定要不要取建议：关闭时一律返回 `None`，走旧评估器路径。
fn rule_advice_for(
    signals: Option<&yino_agent_runtime::ExplicitSignals>,
) -> Option<yino_agent_runtime::PersonaRuleAdvice> {
    if !yino_agent_runtime::PERSONA_RULES_ENABLED_DEFAULT {
        return None;
    }
    let signals = signals?;
    // 全零信号等于「没采集」：此时不介入，与关闭规则层保持完全等价。
    if *signals == yino_agent_runtime::ExplicitSignals::default() {
        return None;
    }
    Some(yino_agent_runtime::advise_persona(signals))
}

/// 规则层精力档映射到人格域记号；无建议时返回 `None`，交由衰减逻辑处理。
fn rule_fatigue(
    advice: Option<&yino_agent_runtime::PersonaRuleAdvice>,
) -> Option<yino_persona::FatigueLevel> {
    match advice?.fatigue {
        yino_agent_runtime::FatigueAdvice::Light => Some(yino_persona::FatigueLevel::Low),
        yino_agent_runtime::FatigueAdvice::Normal => Some(yino_persona::FatigueLevel::Normal),
        yino_agent_runtime::FatigueAdvice::Heavy => Some(yino_persona::FatigueLevel::High),
    }
}

/// 客观疲劳保真仲裁：返回最终疲劳档与命中规则标签。
pub(crate) fn resolve_fatigue(
    model: Option<yino_persona::FatigueLevel>,
    rule: Option<yino_persona::FatigueLevel>,
) -> (Option<yino_persona::FatigueLevel>, &'static str) {
    use yino_persona::FatigueLevel;
    match (model, rule) {
        (Some(FatigueLevel::High), _) => (Some(FatigueLevel::High), "model_used"),
        (Some(FatigueLevel::Low), Some(FatigueLevel::High))
        | (Some(FatigueLevel::Normal), Some(FatigueLevel::High)) => {
            (Some(FatigueLevel::High), "rule_floor_heavy")
        }
        (Some(FatigueLevel::Normal), Some(FatigueLevel::Low)) => {
            (Some(FatigueLevel::Low), "rule_keep_light")
        }
        (Some(level), _) => (Some(level), "model_used"),
        (None, Some(level)) => (Some(level), "rule_fallback"),
        (None, None) => (None, "none"),
    }
}

/// 终态标签；遥测只落稳定小写记号，不落 Debug 输出。
fn final_status_label(status: TurnFinalStatus) -> &'static str {
    match status {
        TurnFinalStatus::Completed => "completed",
        TurnFinalStatus::Failed => "failed",
        TurnFinalStatus::Interrupted => "interrupted",
    }
}

/// 规则层精力档的稳定记号。
fn fatigue_label(advice: yino_agent_runtime::FatigueAdvice) -> &'static str {
    match advice {
        yino_agent_runtime::FatigueAdvice::Light => "light",
        yino_agent_runtime::FatigueAdvice::Normal => "normal",
        yino_agent_runtime::FatigueAdvice::Heavy => "heavy",
    }
}

#[cfg(test)]
#[path = "run_persona_settlement_tests.rs"]
mod tests;

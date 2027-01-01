//! 人格状态机。
//!
//! 每次偏离基线都必须带可审计的 cause；群聊场景只读不写；子代理不产生事件。

use crate::{
    constants::{
        FAILURE_STREAK_RESET_MS, PERSONA_DRIFT_GUARD_BP, WARMTH_DELTA_FRUSTRATED,
        WARMTH_DELTA_POSITIVE,
    },
    domain::{
        pad::{impulse_for_turn, transition_pad, warmth_regress_toward_zero},
        persona_event::{PersonaEvent, TurnFinalStatus},
        persona_state::{FatigueLevel, PersonaState, UserAffect},
        scene_frame::Audience,
    },
};

/// 状态机错误。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PersonaError {
    /// cause 为空。
    EmptyCause,
}

impl std::fmt::Display for PersonaError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EmptyCause => write!(formatter, "人格状态变化必须有非空 cause"),
        }
    }
}

impl std::error::Error for PersonaError {}

/// 一次转移的结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Transition {
    /// 转移后的状态。
    pub state: PersonaState,
    /// 本次变化的原因。
    pub cause: String,
    /// 状态是否有实质变化；`false` 表示调用方不应持久化。
    pub changed: bool,
}

/// 群聊场景的固定说明。
const GROUP_READ_ONLY_CAUSE: &str = "群聊场景（只读）";

/// 执行一次状态转移。
///
/// # Errors
///
/// `Reset` 的 reason 为空时返回 [`PersonaError::EmptyCause`]。
pub fn transition(
    state: &PersonaState,
    event: &PersonaEvent,
    audience: Audience,
) -> Result<Transition, PersonaError> {
    match event {
        PersonaEvent::Reset { reason, now_ms } => {
            let cause = reason.trim();
            if cause.is_empty() {
                return Err(PersonaError::EmptyCause);
            }
            let mut next = PersonaState::baseline(*now_ms);
            next.revision = state.revision.saturating_add(1);
            next.last_cause = cause.to_owned();
            Ok(Transition {
                state: next,
                cause: cause.to_owned(),
                changed: true,
            })
        }
        PersonaEvent::TurnSettled(input) => {
            if audience.is_group() {
                return Ok(Transition {
                    state: state.clone(),
                    cause: GROUP_READ_ONLY_CAUSE.to_owned(),
                    changed: false,
                });
            }
            let (next, cause) = settle(state, input.final_status, input);
            Ok(Transition {
                state: next,
                cause,
                changed: true,
            })
        }
    }
}

fn settle(
    state: &PersonaState,
    final_status: TurnFinalStatus,
    input: &crate::domain::persona_event::TurnSettledInput,
) -> (PersonaState, String) {
    // 空闲超过 2 小时后先清零历史连败，避免隔天单次失败接续昨天计数；
    // 未超时时与规则层观测值取较大值对齐，保留跨进程重启的连续失败上下文。
    let base_streak = if state.revision > 0
        && input.now_ms.saturating_sub(state.updated_at_ms) >= FAILURE_STREAK_RESET_MS
    {
        0
    } else {
        state.failure_streak
    };
    let failure_streak = if final_status.is_failure() {
        base_streak
            .saturating_add(1)
            .max(input.observed_failure_streak.unwrap_or(0))
    } else {
        0
    };
    let familiarity = if final_status == TurnFinalStatus::Completed {
        state.familiarity_saturated()
    } else {
        state.familiarity
    };
    let decayed = i16::from(state.decayed_warmth_offset(input.now_ms));
    let delta = match input.user_affect {
        UserAffect::Positive => i16::from(WARMTH_DELTA_POSITIVE),
        UserAffect::Frustrated => i16::from(WARMTH_DELTA_FRUSTRATED),
        UserAffect::Neutral | UserAffect::Urgent | UserAffect::Unknown => 0,
    };
    let raw_warmth = decayed + delta;
    let regressed = if delta == 0 {
        i16::from(warmth_regress_toward_zero(
            i8::try_from(decayed).unwrap_or(0),
        ))
    } else {
        raw_warmth
    };
    let fatigue_level = decayed_fatigue(state, input);
    let drift_guard = guard_for(input);
    // 漂移纠偏触发时温度额外向 0 收敛一半，避免刚漂移还继续加热。
    let adjusted_warmth = if drift_guard.is_some() {
        regressed / 2
    } else {
        regressed
    };
    let warmth_offset = PersonaState::clamped_offset(adjusted_warmth);
    let elapsed_ms = input.now_ms.saturating_sub(state.updated_at_ms);
    let (mood, emotion) = transition_pad(
        state.mood_vector(),
        state.emotion_vector(),
        elapsed_ms,
        impulse_for_turn(input.user_affect, final_status, fatigue_level),
    );
    let cause = cause_for(
        final_status,
        input.user_affect,
        failure_streak,
        drift_guard.as_deref(),
        input.rule_cause.as_deref(),
    );

    let next = PersonaState {
        revision: state.revision.saturating_add(1),
        warmth_offset,
        familiarity,
        user_affect: input.user_affect,
        fatigue_level,
        mood_p: mood.p,
        mood_a: mood.a,
        mood_d: mood.d,
        emotion_p: emotion.p,
        emotion_a: emotion.a,
        emotion_d: emotion.d,
        failure_streak,
        drift_guard,
        last_cause: cause.clone(),
        updated_at_ms: state.updated_at_ms.max(input.now_ms),
    };
    (next, cause)
}

fn guard_for(input: &crate::domain::persona_event::TurnSettledInput) -> Option<String> {
    if input.persona_drift_bp < PERSONA_DRIFT_GUARD_BP {
        return None;
    }
    input
        .drift_reason
        .as_deref()
        .map(str::trim)
        .filter(|reason| !reason.is_empty())
        .map(ToOwned::to_owned)
}

/// 疲劳度半衰：先把上一轮的值按经过时间向常态回撤，再让本轮评估覆盖它。
fn decayed_fatigue(
    state: &PersonaState,
    input: &crate::domain::persona_event::TurnSettledInput,
) -> FatigueLevel {
    if let Some(level) = input.fatigue_level {
        return level;
    }
    state.decayed_fatigue_level(input.now_ms)
}

fn cause_for(
    final_status: TurnFinalStatus,
    affect: UserAffect,
    failure_streak: u8,
    drift_guard: Option<&str>,
    rule_cause: Option<&str>,
) -> String {
    if final_status == TurnFinalStatus::Interrupted {
        return "本轮被中断".to_owned();
    }
    if final_status == TurnFinalStatus::Failed {
        return format!("连续第 {failure_streak} 次失败");
    }
    if let Some(guard) = drift_guard {
        return format!("上一轮表达漂移：{guard}");
    }
    // 评估器没给情绪判定时用规则层的原因：它不是给日志看的，是给下一轮模型看的。
    if matches!(affect, UserAffect::Neutral | UserAffect::Unknown)
        && let Some(cause) = rule_cause.map(str::trim).filter(|value| !value.is_empty())
    {
        return cause.to_owned();
    }
    match affect {
        UserAffect::Positive => "用户反馈积极".to_owned(),
        UserAffect::Frustrated => "用户受挫，先致意再解决".to_owned(),
        UserAffect::Urgent => "用户状态紧急，收敛节奏".to_owned(),
        UserAffect::Neutral | UserAffect::Unknown => "任务完成".to_owned(),
    }
}

#[cfg(test)]
#[path = "state_machine_tests.rs"]
mod tests;

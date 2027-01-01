//! 表达策略：把内核、状态与场景合成为本轮表达指令。
//!
//! 求值顺序固定为：表达基线、模式默认、命中规则、状态偏移、安全收敛。
//! 不可违背项不参与求值，它们由稳定段渲染始终置于首位。

use crate::{
    constants::GROUP_FORMALITY_BONUS,
    domain::{
        pad::MoodLabel,
        persona_core::{PersonaCore, RuleContext},
        persona_state::{FatigueLevel, PersonaState, UserAffect},
        scene_frame::{Audience, Daypart, PersonaMode, SceneFrame, resolve_mode},
        voice::{HumorLevel, Verbosity, Voice},
    },
};

/// 群聊场景的固定原因说明，避免泄露私聊推断。
const GROUP_CAUSE: &str = "群聊场景";
/// 群聊场景下纠偏提示的脱敏表述。
const GROUP_GUARD: &str = "回归基线";
/// 群聊场景固定语用姿态，不暴露私聊心境、熟悉度或疲劳推断。
const GROUP_STANCE: &str = "客观中立，简洁专业回应，不代入私聊情绪与个人偏好";
/// 群聊场景固定语气标签。
const GROUP_TONE_HINT: &str = "neutral";

/// 本轮表达指令。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpressionDirective {
    /// 推导出的模式。
    pub mode: PersonaMode,
    /// 最终表达参数。
    pub voice: Voice,
    /// 本轮语用姿态短句（来自封闭映射表，绝不拼接用户原文）。
    pub stance: String,
    /// 语音与 TTS 对齐的默认语气标签（封闭集合 `warm/cheerful/serious/empathetic/urgent/neutral`）。
    pub tone_hint: &'static str,
    /// 本轮变化原因；群聊场景固定为脱敏表述。
    pub cause: String,
    /// 待纠偏提示；群聊场景不带原文。
    pub guard: Option<String>,
}

/// 按内核、状态与场景求解本轮表达指令。
#[must_use]
pub fn resolve_expression(
    core: &PersonaCore,
    state: &PersonaState,
    scene: &SceneFrame,
    now_ms: u64,
) -> ExpressionDirective {
    let effective_affect = state.effective_user_affect(now_ms);
    let effective_fatigue = state.decayed_fatigue_level(now_ms);
    let effective_scene = SceneFrame {
        idle_gap_ms: scene
            .idle_gap_ms
            .max(now_ms.saturating_sub(state.updated_at_ms)),
        ..*scene
    };
    let mode = resolve_mode(state, &effective_scene);
    let context = RuleContext {
        mode,
        audience: scene.audience,
        user_affect: effective_affect,
        domain: scene.domain,
        fatigue_level: effective_fatigue,
    };
    let voice = base_voice(core, mode, context);
    let voice = apply_state_offset(voice, state, mode, effective_fatigue, now_ms);
    let voice = converge(voice, scene.daypart);
    let group = scene.audience.is_group();
    let effective_pad = state
        .decayed_mood_vector(now_ms)
        .effective_with_fast(state.decayed_emotion_vector(now_ms));
    let mood_label = effective_pad.label();
    let (stance, tone_hint) = if group {
        (GROUP_STANCE.to_owned(), GROUP_TONE_HINT)
    } else {
        (
            stance_for(
                mode,
                mood_label,
                state,
                effective_affect,
                effective_fatigue,
                voice.warmth,
            )
            .to_owned(),
            tone_hint_for(mode, mood_label, state, effective_affect, voice.warmth),
        )
    };

    ExpressionDirective {
        mode,
        voice,
        stance,
        tone_hint,
        cause: if group {
            GROUP_CAUSE.to_owned()
        } else {
            state.last_cause.clone()
        },
        guard: state.drift_guard.as_ref().map(|_| {
            if group {
                GROUP_GUARD.to_owned()
            } else {
                state.drift_guard.clone().unwrap_or_default()
            }
        }),
    }
}

fn stance_for(
    mode: PersonaMode,
    mood_label: MoodLabel,
    state: &PersonaState,
    effective_affect: UserAffect,
    effective_fatigue: FatigueLevel,
    warmth: u8,
) -> &'static str {
    if mode == PersonaMode::Incident {
        return "短句止损优先，只列已核实事实与下一步";
    }
    if effective_affect == UserAffect::Urgent {
        return "高警觉快节奏：直接给结论与下一步动作，省掉寒暄与铺垫";
    }
    if effective_fatigue == FatigueLevel::High || mood_label == MoodLabel::Protective {
        return "先接住卡点再拆最小步骤，少反问、不堆术语";
    }
    match mood_label {
        MoodLabel::Subdued => "节奏放稳，语气柔和简短，先给一个轻量可执行动作，不催促",
        MoodLabel::Bright if state.familiarity >= 60 => "直给结论，语气放松简短，省掉开场客套",
        MoodLabel::Bright => "直给结论，语气放松简短，适度回应积极反馈",
        MoodLabel::Focused => "目标聚焦，结论先行，按优先级收敛到当前最关键动作",
        MoodLabel::Steady | MoodLabel::Protective => {
            if state.familiarity < 20 {
                "少做假设、多一步简短确认，先给清晰结论再对齐细节"
            } else if state.familiarity >= 60 {
                "默契较高：省掉客套开场，自然衔接上下文直接推进"
            } else if warmth >= 60 {
                "结论先行，语气自然温热，详略贴合当前任务"
            } else {
                "结论先行，语气平和自然，按场景详略得当"
            }
        }
    }
}

fn tone_hint_for(
    mode: PersonaMode,
    mood_label: MoodLabel,
    state: &PersonaState,
    effective_affect: UserAffect,
    warmth: u8,
) -> &'static str {
    match mode {
        PersonaMode::Incident => {
            if effective_affect == UserAffect::Urgent {
                "urgent"
            } else if matches!(effective_affect, UserAffect::Frustrated)
                || matches!(mood_label, MoodLabel::Protective | MoodLabel::Subdued)
            {
                "empathetic"
            } else {
                "serious"
            }
        }
        PersonaMode::Focus => {
            if matches!(mood_label, MoodLabel::Protective | MoodLabel::Subdued) {
                "empathetic"
            } else if mood_label == MoodLabel::Bright {
                "warm"
            } else {
                "serious"
            }
        }
        PersonaMode::Group => "neutral",
        PersonaMode::Casual => match mood_label {
            MoodLabel::Bright => "cheerful",
            MoodLabel::Protective | MoodLabel::Subdued => "empathetic",
            _ if effective_affect == UserAffect::Frustrated => "empathetic",
            _ if effective_affect == UserAffect::Positive => "cheerful",
            _ if warmth >= 55 || state.familiarity >= 60 => "warm",
            _ => "neutral",
        },
    }
}

fn base_voice(core: &PersonaCore, mode: PersonaMode, context: RuleContext) -> Voice {
    let base = match mode {
        PersonaMode::Focus => Voice {
            humor: core.voice.humor.downgrade(),
            ..core.voice
        },
        PersonaMode::Incident => Voice {
            humor: HumorLevel::Off,
            verbosity: Verbosity::Minimal,
            ..core.voice
        },
        PersonaMode::Group => Voice {
            humor: HumorLevel::Off,
            ..core.voice.with_formality_delta(GROUP_FORMALITY_BONUS as i8)
        },
        PersonaMode::Casual => core.voice,
    };
    match core.first_matching_rule(context) {
        Some(rule) => base.apply(rule.voice),
        None => base,
    }
}

fn apply_state_offset(
    voice: Voice,
    state: &PersonaState,
    mode: PersonaMode,
    effective_fatigue: FatigueLevel,
    now_ms: u64,
) -> Voice {
    let mut adjusted = match mode {
        PersonaMode::Group | PersonaMode::Incident => return voice,
        PersonaMode::Casual => {
            let mut next = voice.with_warmth_delta(state.decayed_warmth_offset(now_ms));
            if state.familiarity >= 60 {
                next = next.with_formality_delta(-8);
            }
            next
        }
        PersonaMode::Focus => {
            let mut next = voice.with_warmth_delta(state.decayed_warmth_offset(now_ms) / 2);
            if state.familiarity >= 60 {
                next = next.with_formality_delta(-5);
            }
            next
        }
    };
    if effective_fatigue == FatigueLevel::High {
        adjusted = Voice {
            humor: HumorLevel::Off,
            verbosity: adjusted.verbosity.cap(Verbosity::Concise),
            ..adjusted
        };
    }
    adjusted
}

fn converge(voice: Voice, daypart: Daypart) -> Voice {
    if daypart != Daypart::LateNight {
        return voice;
    }
    Voice {
        verbosity: voice.verbosity.cap(Verbosity::Concise),
        ..voice
    }
}

/// 判断给定受众下是否需要隐藏情绪推断。
#[must_use]
pub const fn hides_affect(audience: Audience) -> bool {
    audience.is_group()
}

#[cfg(test)]
#[path = "expression_policy_tests.rs"]
mod tests;

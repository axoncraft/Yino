//! PAD 快慢双态心境模型：纯整数基点运算，跨平台逐位确定性与可重放。
//!
//! 快态情绪（Emotion）刻画当轮交互激起的瞬时反应，20 分钟半衰；
//! 慢态心境（Mood）刻画近期协作积累的底色心境，6 小时半衰，按惯性系数被快态缓慢拉动。

use serde::{Deserialize, Serialize};

use crate::constants::{
    EMOTION_HALF_LIFE_MS, MOOD_ALPHA_BP, MOOD_HALF_LIFE_MS, MOOD_STEADY_RADIUS_BP, PAD_MAX, PAD_MIN,
};
use crate::domain::persona_event::TurnFinalStatus;
use crate::domain::persona_state::UserAffect;

/// 半衰期每 1/16 段对应的剩余基点表（`round(10_000 * 2^(-k/16))`，`k = 0..=16`）。
const DECAY_SIXTEENTH_TABLE: [u32; 17] = [
    10_000, 9_576, 9_170, 8_781, 8_409, 8_052, 7_711, 7_384, 7_071, 6_771, 6_484, 6_209, 5_946,
    5_694, 5_453, 5_221, 5_000,
];

/// PAD 三维向量，各维取值被夹在 `[-10_000, 10_000]` 基点区间。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PadVector {
    /// 愉悦度（Pleasure）基点。
    pub p: i16,
    /// 唤醒度（Arousal）基点。
    pub a: i16,
    /// 掌控感（Dominance）基点。
    pub d: i16,
}

impl PadVector {
    /// 全零基线向量。
    pub const ZERO: Self = Self { p: 0, a: 0, d: 0 };

    /// 构造基线向量 `(0, 0, 0)`。
    #[must_use]
    pub const fn baseline() -> Self {
        Self::ZERO
    }

    /// 把三个维度都夹到 `[-10_000, 10_000]` 内。
    #[must_use]
    pub const fn clamped(self) -> Self {
        Self {
            p: clamp_i16(self.p),
            a: clamp_i16(self.a),
            d: clamp_i16(self.d),
        }
    }

    /// 按基点比例缩放向量（`factor_bp` 取 `0..=10_000`）。
    #[must_use]
    pub fn scaled(self, factor_bp: u32) -> Self {
        let factor = i64::from(factor_bp.min(10_000));
        let scale = |value: i16| {
            let scaled = (i64::from(value) * factor) / 10_000;
            i16::try_from(scaled).unwrap_or(0)
        };
        Self {
            p: scale(self.p),
            a: scale(self.a),
            d: scale(self.d),
        }
    }

    /// 三个维度绝对值的最大值。
    #[must_use]
    pub const fn max_abs(self) -> i16 {
        let pa = if self.p < 0 { -self.p } else { self.p };
        let aa = if self.a < 0 { -self.a } else { self.a };
        let da = if self.d < 0 { -self.d } else { self.d };
        let m = if pa > aa { pa } else { aa };
        if m > da { m } else { da }
    }

    /// 导出 5 档慢态心境语义标签（低唤醒疲惫主轴优先，避免微弱负 `d` 遮蔽 `Subdued`）。
    #[must_use]
    pub const fn label(self) -> MoodLabel {
        if self.max_abs() < MOOD_STEADY_RADIUS_BP {
            MoodLabel::Steady
        } else if self.a <= -1_000 && self.p <= -600 {
            MoodLabel::Subdued
        } else if self.p <= -600 && self.d < 0 {
            MoodLabel::Protective
        } else if self.p <= -800 && self.a < 600 {
            MoodLabel::Subdued
        } else if self.p >= 1_200 {
            MoodLabel::Bright
        } else {
            MoodLabel::Focused
        }
    }

    /// 把快态情绪（20min 半衰）以 0.5 权重叠加到慢态心境（6h 半衰）上，逐维夹在 `[-10_000, 10_000]`。
    #[must_use]
    pub fn effective_with_fast(self, fast_emotion: Self) -> Self {
        Self {
            p: clamp_pad_i64(i64::from(self.p) + i64::from(fast_emotion.p) / 2),
            a: clamp_pad_i64(i64::from(self.a) + i64::from(fast_emotion.a) / 2),
            d: clamp_pad_i64(i64::from(self.d) + i64::from(fast_emotion.d) / 2),
        }
    }
}

/// 慢态心境的 5 档语义标签。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MoodLabel {
    /// 稳健常态（基线半径 `< 1500`）。
    Steady,
    /// 愉悦轻快。
    Bright,
    /// 专注投入。
    Focused,
    /// 稳妥安抚。
    Protective,
    /// 低沉收敛。
    Subdued,
}

impl MoodLabel {
    /// 返回持久化与提示渲染使用的规范记号。
    #[must_use]
    pub const fn as_token(self) -> &'static str {
        match self {
            Self::Steady => "steady",
            Self::Bright => "bright",
            Self::Focused => "focused",
            Self::Protective => "protective",
            Self::Subdued => "subdued",
        }
    }

    /// 按规范记号解析；未知记号返回 [`MoodLabel::Steady`]。
    #[must_use]
    pub fn parse(token: &str) -> Self {
        match token.trim() {
            "bright" => Self::Bright,
            "focused" => Self::Focused,
            "protective" => Self::Protective,
            "subdued" => Self::Subdued,
            _ => Self::Steady,
        }
    }
}

const fn clamp_i16(value: i16) -> i16 {
    if value < PAD_MIN {
        PAD_MIN
    } else if value > PAD_MAX {
        PAD_MAX
    } else {
        value
    }
}

fn clamp_pad_i64(value: i64) -> i16 {
    let lo = i64::from(PAD_MIN);
    let hi = i64::from(PAD_MAX);
    i16::try_from(value.clamp(lo, hi)).unwrap_or(0)
}

/// 定点半衰剩余因子（返回 `0..=10_000` 基点）。
///
/// 计算方式为「整半衰期右移 + 剩余分数 16 阶查表」：纯整数运算、无浮点误差；
/// `elapsed_ms >= 16 * half_life_ms` 或 `half_life_ms == 0` 时直接返回 `0`。
/// 对任意 `t2 >= t1` 满足 `decay_bp(t2) <= decay_bp(t1)`。
#[must_use]
pub fn decay_bp(elapsed_ms: u64, half_life_ms: u64) -> u32 {
    if half_life_ms == 0 {
        return 0;
    }
    if elapsed_ms >= half_life_ms.saturating_mul(16) {
        return 0;
    }
    let total_sixteenths = (u128::from(elapsed_ms) * 16) / u128::from(half_life_ms);
    let whole_halvings = u32::try_from(total_sixteenths / 16).unwrap_or(u32::MAX);
    let rem = usize::try_from(total_sixteenths % 16).unwrap_or(0);
    if whole_halvings >= 32 {
        return 0;
    }
    let fraction = DECAY_SIXTEENTH_TABLE.get(rem).copied().unwrap_or(0);
    (fraction >> whole_halvings).min(10_000)
}

/// 本轮事件对应的 PAD 冲激向量。
///
/// 终态为失败或中断时优先给「坦诚收紧」冲激，不被同轮其他标签掩盖。
#[must_use]
pub const fn impulse_for(user_affect: UserAffect, final_status: TurnFinalStatus) -> PadVector {
    if matches!(
        final_status,
        TurnFinalStatus::Failed | TurnFinalStatus::Interrupted
    ) {
        return PadVector {
            p: -1_800,
            a: 600,
            d: -1_600,
        };
    }
    match user_affect {
        UserAffect::Positive => PadVector {
            p: 2_400,
            a: 1_000,
            d: 600,
        },
        UserAffect::Frustrated => PadVector {
            p: -1_200,
            a: 800,
            d: -1_400,
        },
        UserAffect::Urgent => PadVector {
            p: -400,
            a: 2_200,
            d: 800,
        },
        UserAffect::Neutral | UserAffect::Unknown => PadVector::ZERO,
    }
}

/// 结合用户情绪、终态与疲劳度的 PAD 冲激向量。
///
/// 高疲劳完成态且非紧急时叠加低唤醒倦怠冲激，使慢态心境能自然进入 `Subdued`。
#[must_use]
pub const fn impulse_for_turn(
    user_affect: UserAffect,
    final_status: TurnFinalStatus,
    fatigue_level: crate::domain::persona_state::FatigueLevel,
) -> PadVector {
    let base = impulse_for(user_affect, final_status);
    if matches!(
        fatigue_level,
        crate::domain::persona_state::FatigueLevel::High
    ) && matches!(final_status, TurnFinalStatus::Completed)
        && !matches!(user_affect, UserAffect::Urgent)
    {
        return PadVector {
            p: clamp_i16(base.p.saturating_add(-900)),
            a: clamp_i16(base.a.saturating_add(-1_800)),
            d: base.d,
        };
    }
    base
}

/// 执行一次快慢双态 PAD 转移（纯函数、逐位确定）。
///
/// 先按 `elapsed_ms` 分别对慢态与快态做定点半衰，再把本轮 `impulse` 加到快态，
/// 最后慢态按 `MOOD_ALPHA_BP` 惯性向新快态靠拢；时钟回拨时 `elapsed_ms` 由调用方饱和减法保证非负。
#[must_use]
pub fn transition_pad(
    mood: PadVector,
    emotion: PadVector,
    elapsed_ms: u64,
    impulse: PadVector,
) -> (PadVector, PadVector) {
    let decayed_emotion = emotion.scaled(decay_bp(elapsed_ms, EMOTION_HALF_LIFE_MS));
    let decayed_mood = mood.scaled(decay_bp(elapsed_ms, MOOD_HALF_LIFE_MS));
    let next_emotion = PadVector {
        p: clamp_pad_i64(i64::from(decayed_emotion.p) + i64::from(impulse.p)),
        a: clamp_pad_i64(i64::from(decayed_emotion.a) + i64::from(impulse.a)),
        d: clamp_pad_i64(i64::from(decayed_emotion.d) + i64::from(impulse.d)),
    };
    let follow = |dm: i16, de: i16| {
        let delta = (i64::from(de) - i64::from(dm)) * MOOD_ALPHA_BP / 10_000;
        clamp_pad_i64(i64::from(dm) + delta)
    };
    let next_mood = PadVector {
        p: follow(decayed_mood.p, next_emotion.p),
        a: follow(decayed_mood.a, next_emotion.a),
        d: follow(decayed_mood.d, next_emotion.d),
    };
    (next_mood.clamped(), next_emotion.clamped())
}

/// 中性轮的 `warmth_offset` 向 0 定点回归（严格向零单调收敛且不越过零）。
#[must_use]
pub fn warmth_regress_toward_zero(value: i8) -> i8 {
    let v = i16::from(value);
    let stepped = if v > 0 {
        (v * 3 / 4).max(v - 1).max(0)
    } else if v < 0 {
        (v * 3 / 4).min(v + 1).min(0)
    } else {
        0
    };
    i8::try_from(stepped).unwrap_or(0)
}

#[cfg(test)]
#[path = "pad_tests.rs"]
mod tests;

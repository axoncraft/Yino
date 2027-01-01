//! PAD 双态心境的性质测试与状态机集成不变量。

use super::*;
use crate::domain::{
    persona_event::{PersonaEvent, TurnSettledInput},
    persona_state::PersonaState,
    scene_frame::Audience,
    state_machine::transition,
};

/// 确定性线性同余伪随机源，测试无需额外随机数依赖。
struct Lcg(u64);

impl Lcg {
    fn next_u64(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        self.0
    }

    fn range_i16(&mut self, lo: i32, hi: i32) -> i16 {
        let span = u64::try_from(hi - lo).unwrap_or(1).max(1);
        let offset = i32::try_from(self.next_u64() % span).unwrap_or(0);
        i16::try_from(lo + offset).unwrap_or(0)
    }
}

#[test]
fn decay_bp_is_bounded_monotonic_and_reaches_zero() {
    assert_eq!(decay_bp(0, MOOD_HALF_LIFE_MS), 10_000);
    assert_eq!(decay_bp(MOOD_HALF_LIFE_MS, MOOD_HALF_LIFE_MS), 5_000);
    assert_eq!(decay_bp(u64::MAX, MOOD_HALF_LIFE_MS), 0);
    assert_eq!(decay_bp(1_000, 0), 0);
    assert_eq!(
        decay_bp(EMOTION_HALF_LIFE_MS * 16, EMOTION_HALF_LIFE_MS),
        0,
        "满 16 个半衰期必须严格归零"
    );
    for half_life in [EMOTION_HALF_LIFE_MS, MOOD_HALF_LIFE_MS] {
        let mut prev = 10_000_u32;
        for step in 0..=300_u64 {
            let t = step * (half_life / 150);
            let value = decay_bp(t, half_life);
            assert!(value <= 10_000 && value <= prev, "半衰因子必须单调不增");
            prev = value;
        }
    }
}

#[test]
fn pad_transition_stays_bounded_deterministic_and_handles_clock_skew() {
    let mut rng = Lcg(0x5eed_cafe_f00d_beef);
    let affects = [
        UserAffect::Neutral,
        UserAffect::Positive,
        UserAffect::Frustrated,
        UserAffect::Urgent,
        UserAffect::Unknown,
    ];
    let statuses = [
        TurnFinalStatus::Completed,
        TurnFinalStatus::Failed,
        TurnFinalStatus::Interrupted,
    ];
    for _ in 0..2_000 {
        let mut state = PersonaState {
            warmth_offset: rng.range_i16(-20, 20) as i8,
            mood_p: rng.range_i16(-12_000, 12_000),
            mood_a: rng.range_i16(-12_000, 12_000),
            mood_d: rng.range_i16(-12_000, 12_000),
            emotion_p: rng.range_i16(-12_000, 12_000),
            emotion_a: rng.range_i16(-12_000, 12_000),
            emotion_d: rng.range_i16(-12_000, 12_000),
            ..PersonaState::baseline(1_000_000)
        };
        for _ in 0..8 {
            let jump = rng.next_u64() % 50_000_000;
            let now_ms = if rng.next_u64().is_multiple_of(4) {
                state.updated_at_ms.saturating_sub(jump)
            } else if rng.next_u64().is_multiple_of(97) {
                u64::MAX
            } else {
                state.updated_at_ms.saturating_add(jump)
            };
            let event = PersonaEvent::TurnSettled(TurnSettledInput {
                final_status: statuses[usize::try_from(rng.next_u64() % 3).unwrap_or(0)],
                user_affect: affects[usize::try_from(rng.next_u64() % 5).unwrap_or(0)],
                fatigue_level: None,
                persona_drift_bp: u16::try_from(rng.next_u64() % 10_001).unwrap_or(0),
                drift_reason: Some("语气偏离基线".to_owned()),
                now_ms,
                observed_failure_streak: None,
                rule_cause: None,
            });
            let first = transition(&state, &event, Audience::Private).expect("私聊转移成功");
            let second = transition(&state, &event, Audience::Private).expect("重放转移成功");
            assert_eq!(first, second, "相同输入必须逐位确定");
            for value in [
                first.state.mood_p,
                first.state.mood_a,
                first.state.mood_d,
                first.state.emotion_p,
                first.state.emotion_a,
                first.state.emotion_d,
            ] {
                assert!((-10_000..=10_000).contains(&value), "PAD 越界：{value}");
            }
            assert!((-20..=20).contains(&first.state.warmth_offset));
            state = first.state;
        }
    }
}

#[test]
fn zero_impulse_decay_is_bounded_and_converges_to_zero() {
    let mut mood = PadVector {
        p: 8_000,
        a: -6_000,
        d: 5_000,
    };
    let mut emotion = PadVector {
        p: -7_000,
        a: 9_000,
        d: -4_000,
    };
    for elapsed in [0, 60_000, 600_000, 1_200_000, 21_600_000, u64::MAX] {
        let prev_emotion = emotion;
        let envelope = PadVector {
            p: mood.p.abs().max(emotion.p.abs()),
            a: mood.a.abs().max(emotion.a.abs()),
            d: mood.d.abs().max(emotion.d.abs()),
        };
        let (next_mood, next_emotion) = transition_pad(mood, emotion, elapsed, PadVector::ZERO);
        for (next, prev) in [
            (next_emotion.p, prev_emotion.p),
            (next_emotion.a, prev_emotion.a),
            (next_emotion.d, prev_emotion.d),
        ] {
            assert!(
                next.abs() <= prev.abs(),
                "零冲量下快态各维绝对值必须单调不增"
            );
        }
        for (next, bound) in [
            (next_mood.p, envelope.p),
            (next_mood.a, envelope.a),
            (next_mood.d, envelope.d),
        ] {
            assert!(
                next.abs() <= bound,
                "零冲量下慢态凸组合不得放大超出快慢态包络"
            );
        }
        mood = next_mood;
        emotion = next_emotion;
    }
    assert_eq!(mood, PadVector::ZERO, "零冲量充分时间后慢态必须归零");
    assert_eq!(emotion, PadVector::ZERO, "零冲量充分时间后快态必须归零");

    let mut aligned_mood = PadVector {
        p: 8_000,
        a: -6_000,
        d: 5_000,
    };
    let mut aligned_emotion = PadVector {
        p: 4_000,
        a: -3_000,
        d: 2_000,
    };
    for _ in 0..8 {
        let prev = aligned_mood;
        let (next_mood, next_emotion) =
            transition_pad(aligned_mood, aligned_emotion, 60_000, PadVector::ZERO);
        for (next, before) in [
            (next_mood.p, prev.p),
            (next_mood.a, prev.a),
            (next_mood.d, prev.d),
        ] {
            assert!(
                next.abs() <= before.abs(),
                "同号且慢态占优时慢态绝对值不得增大"
            );
            assert!(
                next == 0 || next.signum() == before.signum(),
                "慢态收敛不得越过零点变号"
            );
        }
        aligned_mood = next_mood;
        aligned_emotion = next_emotion;
    }
    let (m0, e0) = transition_pad(
        PadVector {
            p: 5_000,
            a: 5_000,
            d: 5_000,
        },
        PadVector {
            p: 5_000,
            a: 5_000,
            d: 5_000,
        },
        0,
        PadVector::ZERO,
    );
    assert_eq!(m0.p, 5_000);
    assert_eq!(e0.p, 5_000);
}

#[test]
fn mood_label_stays_steady_within_baseline_radius() {
    assert_eq!(
        PadVector {
            p: 1_499,
            a: -1_499,
            d: 1_499
        }
        .label(),
        MoodLabel::Steady
    );
    assert_ne!(
        PadVector {
            p: 4_000,
            a: 2_000,
            d: 1_000
        }
        .label(),
        MoodLabel::Steady
    );
    assert_eq!(
        PadVector {
            p: -2_400,
            a: 1_000,
            d: -2_000
        }
        .label(),
        MoodLabel::Protective
    );
    assert_eq!(
        PadVector {
            p: -900,
            a: -1_800,
            d: -200
        }
        .label(),
        MoodLabel::Subdued,
        "高疲劳低唤醒即使残留微弱负 d 也应判为 Subdued"
    );
    let combined = PadVector::ZERO.effective_with_fast(PadVector {
        p: 3_000,
        a: 1_000,
        d: 600,
    });
    assert_eq!(combined.label(), MoodLabel::Bright);
}

#[test]
fn warmth_offset_regresses_to_zero_and_halves_on_drift_guard() {
    assert_eq!(warmth_regress_toward_zero(1), 0);
    assert_eq!(warmth_regress_toward_zero(-1), 0);
    assert_eq!(warmth_regress_toward_zero(0), 0);
    for start in [-20_i8, -5, 5, 20] {
        let mut v = start;
        for _ in 0..30 {
            let next = warmth_regress_toward_zero(v);
            assert!(next.abs() <= v.abs());
            v = next;
        }
        assert_eq!(v, 0);
    }
    let state = PersonaState {
        warmth_offset: 12,
        updated_at_ms: 0,
        ..PersonaState::baseline(0)
    };
    let neutral = transition(
        &state,
        &PersonaEvent::TurnSettled(TurnSettledInput {
            final_status: TurnFinalStatus::Completed,
            user_affect: UserAffect::Neutral,
            fatigue_level: None,
            persona_drift_bp: 0,
            drift_reason: None,
            now_ms: 1_000,
            observed_failure_streak: None,
            rule_cause: None,
        }),
        Audience::Private,
    )
    .expect("中性转移");
    assert!(neutral.state.warmth_offset < 12 && neutral.state.warmth_offset >= 0);

    let drifted = transition(
        &state,
        &PersonaEvent::TurnSettled(TurnSettledInput {
            final_status: TurnFinalStatus::Completed,
            user_affect: UserAffect::Positive,
            fatigue_level: None,
            persona_drift_bp: 8_500,
            drift_reason: Some("过度正式".to_owned()),
            now_ms: 1_000,
            observed_failure_streak: None,
            rule_cause: None,
        }),
        Audience::Private,
    )
    .expect("漂移转移");
    // (12 + 5) = 17，触发 drift_guard 后向零折半得 8。
    assert_eq!(drifted.state.warmth_offset, 8);
}

#[test]
fn all_five_mood_labels_are_reachable_from_baseline() {
    use crate::domain::persona_state::FatigueLevel;

    let run = |affect: UserAffect, status: TurnFinalStatus, fatigue: FatigueLevel, rounds: u64| {
        let mut state = PersonaState::baseline(0);
        for i in 1..=rounds {
            let event = PersonaEvent::TurnSettled(TurnSettledInput {
                final_status: status,
                user_affect: affect,
                fatigue_level: Some(fatigue),
                persona_drift_bp: 0,
                drift_reason: None,
                now_ms: i * 10_000,
                observed_failure_streak: None,
                rule_cause: None,
            });
            state = transition(&state, &event, Audience::Private)
                .expect("私聊转移成功")
                .state;
        }
        state.mood_vector().label()
    };

    assert_eq!(
        PersonaState::baseline(0).mood_vector().label(),
        MoodLabel::Steady
    );
    assert_eq!(
        run(
            UserAffect::Positive,
            TurnFinalStatus::Completed,
            FatigueLevel::Normal,
            5
        ),
        MoodLabel::Bright
    );
    assert_eq!(
        run(
            UserAffect::Urgent,
            TurnFinalStatus::Completed,
            FatigueLevel::Normal,
            5
        ),
        MoodLabel::Focused
    );
    assert_eq!(
        run(
            UserAffect::Frustrated,
            TurnFinalStatus::Completed,
            FatigueLevel::Normal,
            5
        ),
        MoodLabel::Protective
    );
    assert_eq!(
        run(
            UserAffect::Neutral,
            TurnFinalStatus::Completed,
            FatigueLevel::High,
            5
        ),
        MoodLabel::Subdued
    );
}

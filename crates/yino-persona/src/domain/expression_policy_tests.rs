//! 表达策略边界用例。

use super::*;
use crate::constants::PERSONA_DRIFT_GUARD_BP;
use crate::domain::{
    persona_core::{Identity, RuleCondition, SceneRule},
    persona_state::UserAffect,
    scene_frame::Channel,
    voice::{HumorLevel, Verbosity, VoicePatch},
};

fn core_with(playful: bool, rules: Vec<SceneRule>) -> PersonaCore {
    PersonaCore {
        identity: Identity {
            name: "Yino".to_owned(),
            address: "你".to_owned(),
            role: "个人专属助理".to_owned(),
        },
        backstory: "来自工程一线。".to_owned(),
        invariants: vec!["依据事实作答".to_owned()],
        traits: vec!["沉稳".to_owned()],
        voice: Voice::new(
            40,
            60,
            if playful {
                HumorLevel::Playful
            } else {
                HumorLevel::Subtle
            },
            Verbosity::Detailed,
        ),
        rules,
    }
}

fn scene(audience: Audience, has_workspace: bool, daypart: Daypart) -> SceneFrame {
    SceneFrame::new(Channel::Cli, audience, daypart, has_workspace, 0)
}

#[test]
fn focus_downgrades_humor_one_level() {
    let directive = resolve_expression(
        &core_with(true, Vec::new()),
        &PersonaState::baseline(0),
        &scene(Audience::Private, true, Daypart::Afternoon),
        0,
    );

    assert_eq!(directive.mode, PersonaMode::Focus);
    assert_eq!(directive.voice.humor, HumorLevel::Subtle);
}

#[test]
fn incident_forces_minimal_verbosity_and_no_humor() {
    let state = PersonaState {
        user_affect: UserAffect::Frustrated,
        fatigue_level: crate::domain::persona_state::FatigueLevel::Normal,
        ..PersonaState::baseline(0)
    };

    let directive = resolve_expression(
        &core_with(true, Vec::new()),
        &state,
        &scene(Audience::Private, true, Daypart::Evening),
        0,
    );

    assert_eq!(directive.mode, PersonaMode::Incident);
    assert_eq!(directive.voice.humor, HumorLevel::Off);
    assert_eq!(directive.voice.verbosity, Verbosity::Minimal);
}

#[test]
fn group_hides_private_inference_and_raises_formality() {
    let state = PersonaState {
        user_affect: UserAffect::Frustrated,
        fatigue_level: crate::domain::persona_state::FatigueLevel::Normal,
        last_cause: "用户受挫，先致意再解决".to_owned(),
        drift_guard: Some("上一轮过度寒暄".to_owned()),
        ..PersonaState::baseline(0)
    };

    let directive = resolve_expression(
        &core_with(true, Vec::new()),
        &state,
        &scene(Audience::Group, true, Daypart::Afternoon),
        0,
    );

    assert_eq!(directive.mode, PersonaMode::Group);
    assert_eq!(directive.voice.humor, HumorLevel::Off);
    assert_eq!(directive.voice.formality, 80);
    assert_eq!(directive.cause, "群聊场景");
    assert_eq!(directive.guard.as_deref(), Some("回归基线"));
    assert!(!directive.cause.contains("受挫"));
}

#[test]
fn first_matching_rule_wins_over_mode_defaults() {
    let rules = vec![
        SceneRule {
            when: RuleCondition {
                mode: Some(PersonaMode::Focus),
                audience: None,
                user_affect: None,
                domain: None,
                fatigue_level: None,
            },
            voice: VoicePatch {
                verbosity: Some(Verbosity::Minimal),
                ..VoicePatch::default()
            },
        },
        SceneRule {
            when: RuleCondition::default(),
            voice: VoicePatch::default(),
        },
    ];

    let directive = resolve_expression(
        &core_with(false, rules),
        &PersonaState::baseline(0),
        &scene(Audience::Private, true, Daypart::Afternoon),
        0,
    );

    assert_eq!(directive.voice.verbosity, Verbosity::Minimal);
}

#[test]
fn warmth_offset_applies_full_in_casual_damped_in_focus_and_zero_in_group_or_incident() {
    let state = PersonaState {
        warmth_offset: 10,
        familiarity: 65,
        fatigue_level: FatigueLevel::High,
        ..PersonaState::baseline(0)
    };

    let casual = resolve_expression(
        &core_with(false, Vec::new()),
        &state,
        &scene(Audience::Private, false, Daypart::Afternoon),
        0,
    );
    let focus = resolve_expression(
        &core_with(false, Vec::new()),
        &state,
        &scene(Audience::Private, true, Daypart::Afternoon),
        0,
    );
    let group = resolve_expression(
        &core_with(false, Vec::new()),
        &state,
        &scene(Audience::Group, false, Daypart::Afternoon),
        0,
    );

    assert_eq!(casual.mode, PersonaMode::Casual);
    assert_eq!(casual.voice.warmth, 50);
    assert_eq!(casual.voice.formality, 52);
    assert_eq!(casual.voice.humor, HumorLevel::Off);
    assert_eq!(casual.voice.verbosity, Verbosity::Concise);

    assert_eq!(focus.mode, PersonaMode::Focus);
    assert_eq!(focus.voice.warmth, 45);
    assert_eq!(focus.voice.formality, 55);
    assert_eq!(focus.voice.humor, HumorLevel::Off);
    assert_eq!(focus.voice.verbosity, Verbosity::Concise);

    assert_eq!(group.mode, PersonaMode::Group);
    assert_eq!(group.voice.warmth, 40);
    assert_eq!(group.voice.formality, 80);
}

#[test]
fn fast_emotion_drives_expression_immediately_and_decays_overnight() {
    let core = core_with(false, Vec::new());
    let positive = PersonaState {
        emotion_p: 3_600,
        emotion_a: 1_200,
        emotion_d: 600,
        ..PersonaState::baseline(1_000)
    };
    let casual = resolve_expression(
        &core,
        &positive,
        &scene(Audience::Private, false, Daypart::Afternoon),
        1_000,
    );
    assert_eq!(casual.tone_hint, "cheerful");
    let focus = resolve_expression(
        &core,
        &positive,
        &scene(Audience::Private, true, Daypart::Afternoon),
        1_000,
    );
    assert_eq!(focus.tone_hint, "warm");

    let faded = resolve_expression(
        &core,
        &positive,
        &scene(Audience::Private, true, Daypart::Afternoon),
        1_000 + 2 * 60 * 60 * 1_000,
    );
    assert_eq!(faded.tone_hint, "serious");
}

#[test]
fn late_night_caps_verbosity_but_keeps_other_fields() {
    let directive = resolve_expression(
        &core_with(false, Vec::new()),
        &PersonaState::baseline(0),
        &scene(Audience::Private, false, Daypart::LateNight),
        0,
    );

    assert_eq!(directive.voice.verbosity, Verbosity::Concise);
    assert_eq!(directive.voice.warmth, 40);
}

#[test]
fn drift_guard_passes_through_for_private_but_not_group() {
    let state = PersonaState {
        drift_guard: Some("过度寒暄".to_owned()),
        ..PersonaState::baseline(0)
    };
    let core = core_with(false, Vec::new());

    let private = resolve_expression(
        &core,
        &state,
        &scene(Audience::Private, false, Daypart::Afternoon),
        0,
    );
    assert_eq!(private.guard.as_deref(), Some("过度寒暄"));

    let group = resolve_expression(
        &core,
        &state,
        &scene(Audience::Group, false, Daypart::Afternoon),
        0,
    );
    assert_eq!(group.guard.as_deref(), Some("回归基线"));
}

#[test]
fn drift_threshold_constant_matches_contract() {
    assert_eq!(PERSONA_DRIFT_GUARD_BP, 7_000);
    assert!(hides_affect(Audience::Group));
    assert!(!hides_affect(Audience::Private));
}

#[test]
fn overnight_read_decays_incident_fatigue_and_mood() {
    let updated_at = 1_000_000_u64;
    let state = PersonaState {
        revision: 5,
        failure_streak: 3,
        user_affect: UserAffect::Frustrated,
        fatigue_level: crate::domain::persona_state::FatigueLevel::High,
        mood_p: -2_400,
        mood_a: 400,
        mood_d: -1_800,
        updated_at_ms: updated_at,
        ..PersonaState::baseline(updated_at)
    };
    let core = core_with(false, Vec::new());

    let immediate = resolve_expression(
        &core,
        &state,
        &scene(Audience::Private, true, Daypart::Evening),
        updated_at,
    );
    assert_eq!(immediate.mode, PersonaMode::Incident);

    let ten_hours_later = updated_at + 10 * 60 * 60 * 1_000;
    let next_morning = resolve_expression(
        &core,
        &state,
        &scene(Audience::Private, true, Daypart::Morning),
        ten_hours_later,
    );
    assert_eq!(next_morning.mode, PersonaMode::Focus);
    assert_eq!(
        state.decayed_fatigue_level(ten_hours_later),
        FatigueLevel::Normal
    );
    assert_eq!(
        state.decayed_mood_vector(ten_hours_later).label(),
        MoodLabel::Steady
    );
}

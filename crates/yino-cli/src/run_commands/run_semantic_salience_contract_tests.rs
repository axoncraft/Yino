//! 语义显著性评估契约、跨 crate 常量一致性与短句快筛回归测试。

use yino_agent_runtime::{
    ExecutionEvidenceIndex, SemanticSalienceSignals, TurnFinalStatus, TurnOutcomeEnvelope,
};

use super::{
    parse_semantic_assessment, semantic_salience_output_schema,
    should_skip_semantic_salience_locally, summarize_salience_skip_detail,
};

fn empty_completed_envelope(user_msg: &str) -> TurnOutcomeEnvelope {
    TurnOutcomeEnvelope {
        conversation_id: "conversation-1".to_owned(),
        turn_id: "t-1".to_owned(),
        agent_path: "/root".to_owned(),
        user_intent_summary: user_msg.to_owned(),
        assistant_outcome_summary: "完成".to_owned(),
        user_message_ref: "message:user:1".to_owned(),
        execution_evidence: ExecutionEvidenceIndex::default(),
        selected_skill: None,
        final_status: TurnFinalStatus::Completed,
    }
}

#[test]
fn output_schema_uses_persona_drift_bp_key_consistently() {
    let schema = semantic_salience_output_schema();
    assert!(schema["properties"].get("personaDriftBp").is_some());
    assert!(schema["properties"].get("personaDrift").is_none());
    let required = schema["required"].as_array().expect("required 必须为数组");
    assert!(required.iter().any(|item| item == "personaDriftBp"));
    assert!(!required.iter().any(|item| item == "personaDrift"));
}

#[test]
fn persona_drift_bp_deserializes_and_triggers_guard_contract() {
    let raw = serde_json::json!({
        "schemaVersion": yino_agent_runtime::SEMANTIC_SALIENCE_SCHEMA_VERSION,
        "shouldReflect": false,
        "candidateTypes": [],
        "signals": serde_json::to_value(SemanticSalienceSignals::default()).unwrap(),
        "evidenceRefs": [],
        "reason": "回答偏离了简洁底色",
        "userAffect": "neutral",
        "userFatigue": null,
        "personaDriftBp": 7_500,
        "driftReason": "客套过长且回避结论",
        "styleCandidate": null
    });
    let assessment =
        parse_semantic_assessment(&raw.to_string(), &empty_completed_envelope("帮我总结"))
            .expect("personaDriftBp=7500 带 driftReason 必须通过校验");
    assert_eq!(assessment.persona_drift_bp, Some(7_500));
    assert_eq!(
        assessment.drift_reason.as_deref(),
        Some("客套过长且回避结论")
    );
}

#[test]
fn cross_crate_persona_constants_stay_aligned() {
    assert_eq!(
        yino_agent_runtime::STYLE_CANDIDATE_MAX_CHARS,
        yino_persona::constants::MAX_LEARNED_STYLE_CHARS
    );
    assert_eq!(
        yino_agent_runtime::PERSONA_DRIFT_GUARD_BASIS_POINTS,
        yino_persona::constants::PERSONA_DRIFT_GUARD_BP
    );
}

#[test]
fn short_affect_and_feedback_messages_bypass_local_skip() {
    let should_keep = [
        "谢谢，太好了",
        "真棒",
        "搞定了，给力",
        "不错很舒服",
        "赞，帮大忙",
        "快点吧有点急",
        "又错了，卡住",
        "咋还不行无语",
        "太长了说重点",
        "太啰嗦了",
        "展开说说",
        "太短了",
        "thanks, awesome!",
        "hurry, stuck here",
        "keep it brief",
    ];
    for sample in should_keep {
        let envelope = empty_completed_envelope(sample);
        assert!(
            should_skip_semantic_salience_locally(&envelope).is_none(),
            "短句反馈不应被快筛跳过：{sample}"
        );
    }

    let should_skip = ["1", "ls", "继续", "ok"];
    for sample in should_skip {
        let envelope = empty_completed_envelope(sample);
        assert!(
            should_skip_semantic_salience_locally(&envelope).is_some(),
            "纯指令或纯确认仍应跳过：{sample}"
        );
    }
}

#[test]
fn style_candidate_requires_style_in_candidate_types() {
    let env = empty_completed_envelope("以后少说废话");
    let missing_type = serde_json::json!({
        "schemaVersion": yino_agent_runtime::SEMANTIC_SALIENCE_SCHEMA_VERSION,
        "shouldReflect": false,
        "candidateTypes": [],
        "signals": serde_json::to_value(SemanticSalienceSignals::default()).unwrap(),
        "evidenceRefs": [],
        "reason": "纯风格偏好",
        "userAffect": "neutral",
        "userFatigue": null,
        "personaDriftBp": 0,
        "driftReason": null,
        "styleCandidate": "少说废话，结论先行",
        "styleMeta": null
    });
    assert!(
        parse_semantic_assessment(&missing_type.to_string(), &env).is_none(),
        "填写了 styleCandidate 却未标记 style 类型应被拒绝"
    );

    let valid_style = serde_json::json!({
        "schemaVersion": yino_agent_runtime::SEMANTIC_SALIENCE_SCHEMA_VERSION,
        "shouldReflect": true,
        "candidateTypes": ["style"],
        "signals": serde_json::to_value(SemanticSalienceSignals::default()).unwrap(),
        "evidenceRefs": ["message:user:1"],
        "reason": "用户明确表达回复风格偏好",
        "userAffect": "neutral",
        "userFatigue": null,
        "personaDriftBp": 0,
        "driftReason": null,
        "styleCandidate": "少说废话，结论先行",
        "styleMeta": {
            "category": "delivery",
            "scope": "global",
            "polarity": "prefer"
        }
    });
    let parsed = parse_semantic_assessment(&valid_style.to_string(), &env)
        .expect("纯风格偏好带 shouldReflect=true 与 userMessageRef 应通过校验");
    assert_eq!(
        parsed.reflection_tier(&env),
        yino_agent_runtime::ReflectionTier::Skip,
        "纯风格偏好不走记忆反思通道"
    );
}

#[test]
fn summarize_salience_skip_detail_compacts_and_truncates() {
    assert_eq!(summarize_salience_skip_detail("  \n\t  "), "无摘要");
    let compact = summarize_salience_skip_detail("第一行\n  第二行\t内容");
    assert_eq!(compact, "第一行 第二行 内容");

    let long_raw = "错".repeat(150);
    let truncated = summarize_salience_skip_detail(&long_raw);
    assert!(truncated.ends_with('…'));
    assert_eq!(truncated.chars().count(), 121);
}

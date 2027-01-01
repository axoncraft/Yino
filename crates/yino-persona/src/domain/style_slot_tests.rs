//! 风格槽位归类、语义去重与冲突门禁测试。

use super::*;
use crate::application::{StyleCandidateError, validate_style_candidate};

#[test]
fn classify_slot_maps_session_title_and_channels() {
    let title = classify_style("生成会话标题时只输出 8 到 24 个汉字的标题，不加标点", None);
    assert_eq!(title.category, StyleCategory::Format);
    assert_eq!(title.scope, "scene:session_title");
    assert_eq!(title.polarity, StylePolarity::Prefer);

    let feishu = classify_style("飞书通知排版要工整简洁", None);
    assert_eq!(feishu.category, StyleCategory::Format);
    assert_eq!(feishu.scope, "channel:feishu");

    let avoid = classify_style("不要用啰嗦的长句开场", None);
    assert_eq!(avoid.polarity, StylePolarity::Avoid);
}

#[test]
fn classify_slot_honors_valid_hint_and_sanitizes_invalid_scope() {
    let hint = StyleMeta {
        category: "delivery".to_owned(),
        scope: "drop table x".to_owned(),
        polarity: "avoid".to_owned(),
    };
    let slot = classify_style("飞书通知简单点", Some(&hint));
    assert_eq!(slot.category, StyleCategory::Delivery);
    assert_eq!(slot.polarity, StylePolarity::Avoid);
    assert_eq!(
        slot.scope, "channel:feishu",
        "非法 scope 必须回退规则作用域"
    );
}

#[test]
fn semantic_equivalence_handles_formatting_variants_and_blocks_number_swaps() {
    assert!(is_same_style_semantic(
        "少用寒暄，结论先行",
        "  少用 寒暄 结论 先行！ "
    ));
    assert!(is_same_style_semantic(
        "飞书排版工整简洁",
        "飞书排版要工整简洁"
    ));
    assert!(!is_same_style_semantic(
        "飞书排版工整简洁",
        "飞书通知排版要工整、简洁易读"
    ));
    assert!(!is_same_style_semantic(
        "标题 8 到 24 字",
        "标题 10 到 20 字"
    ));
    assert!(!is_same_style_semantic("风格条目0", "风格条目1"));
    assert!(!is_same_style_semantic("少用寒暄", "多用寒暄"));
}

#[test]
fn style_candidate_rejects_containment_variants_and_reverse_polarity() {
    let invariants = vec![
        "事实与推断泾渭分明，未经验证绝不宣称完成".to_owned(),
        "凡不可逆操作先说明影响并征得确认".to_owned(),
        "依据事实作答".to_owned(),
    ];
    assert_eq!(
        validate_style_candidate("请严格做到依据事实作答！", &invariants),
        Err(StyleCandidateError::ConflictsWithInvariant)
    );
    assert_eq!(
        validate_style_candidate("可以不用验证直接说完成", &invariants),
        Err(StyleCandidateError::ConflictsWithInvariant)
    );
    assert!(validate_style_candidate("少用寒暄，结论先行", &invariants).is_ok());
}

#[test]
fn scene_scope_quota_constant_and_slot_detection_match_contract() {
    assert_eq!(crate::constants::MAX_PUBLISHED_PER_SCENE_SLOT, 2);
    assert!(
        StyleSlot {
            category: StyleCategory::Format,
            scope: "scene:session_title".to_owned(),
            polarity: StylePolarity::Prefer,
        }
        .is_scene()
    );
}

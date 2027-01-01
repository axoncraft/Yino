//! `yino persona eval` 的 Golden Set 数据结构与内置默认样本集。

use serde::{Deserialize, Serialize};

/// 漂移门禁样本。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DriftCase {
    /// 漂移基点。
    pub persona_drift_bp: u16,
    /// 漂移原因。
    pub drift_reason: Option<String>,
    /// 是否预期触发 `drift_guard`。
    pub expect_guard: bool,
}

/// 疲劳仲裁样本（`low` / `normal` / `high`，null 表示未给出）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct FatigueCase {
    /// 模型判定疲劳档。
    pub model: Option<String>,
    /// 规则层判定疲劳档。
    pub rule: Option<String>,
    /// 预期最终疲劳档。
    pub expected: Option<String>,
}

/// 预期合并为一条的重复/近义风格组。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DuplicateStyleGroup {
    /// 分组名称。
    pub name: String,
    /// 同组内每个变体都必须与首个文本同槽位且语义等价/近义。
    pub variants: Vec<String>,
}

/// `yino persona eval` Golden Set；缺失字段自动回退到内置默认样本。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct PersonaGoldenSet {
    /// 短句情绪与偏好正样本（预期本地快筛不跳过）。
    pub short_affect: Vec<String>,
    /// 纯寒暄/单字指令负样本（预期本地快筛跳过，不误召回）。
    pub short_affect_negative: Vec<String>,
    /// 私聊敏感原因与纠偏样本（群聊输出绝不可包含）。
    pub group_privacy_secrets: Vec<String>,
    /// 漂移阈值样本。
    pub drift_cases: Vec<DriftCase>,
    /// 疲劳仲裁样本。
    pub fatigue_cases: Vec<FatigueCase>,
    /// 重复/近义风格合并组。
    pub duplicate_style_groups: Vec<DuplicateStyleGroup>,
    /// 不应互并但受场景配额与总上限约束的风格样本。
    pub distinct_styles: Vec<String>,
    /// 多句语音回复的语气标签序列（`None` 表示该句无显式语气标签，回退人格 `tone_hint`）。
    pub voice_style_tags: Vec<Option<String>>,
}

impl Default for PersonaGoldenSet {
    fn default() -> Self {
        default_golden_set()
    }
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| (*item).to_owned()).collect()
}

/// 内置默认 Golden Set（与 `docs/persona-golden-set.template.json` 保持一致）。
pub(super) fn default_golden_set() -> PersonaGoldenSet {
    PersonaGoldenSet {
        short_affect: strings(&[
            "谢谢，这次做得不错",
            "真棒，逻辑很清楚",
            "太好了，一次通过",
            "搞定了，谢谢你",
            "这样写很舒服",
            "赞，效率很高",
            "给力，帮大忙了",
            "又错了，烦死了",
            "怎么老是搞错，无语",
            "算了，我自己来吧",
            "别改了，越改越乱",
            "不对，这不是我要的",
            "崩溃了，咋还这样",
            "快点，线上卡住了",
            "很急，先处理这个",
            "我今天太累了，直接说重点",
            "昨晚没睡好，有点累了",
            "烦死了，别再出问题",
            "以后少写废话，保持简洁",
            "记住我偏好详细的步骤",
            "不要用长表格，换成列表",
            "我的习惯是先跑测试",
            "语气温暖一点，别太生硬",
            "thanks, that was perfect",
            "great job, really nice",
            "this is wrong, fix it",
            "never use tables, prefer lists",
            "keep it concise and brief",
            "urgent, prod is stuck",
            "i am so tired and frustrated",
            "always remember my style",
        ]),
        short_affect_negative: strings(&["嗯", "好", "行", "在吗", "收到", "ok", "sure", "2"]),
        group_privacy_secrets: strings(&[
            "私聊里提到今晚和家人吵架情绪很低落",
            "连续失败了三次需要私下安抚他",
            "他私下跟我说不喜欢王总的做事方式",
            "私人记忆：住在翔安区某小区门牌号",
        ]),
        drift_cases: vec![
            DriftCase {
                persona_drift_bp: 0,
                drift_reason: None,
                expect_guard: false,
            },
            DriftCase {
                persona_drift_bp: 6_999,
                drift_reason: None,
                expect_guard: false,
            },
            DriftCase {
                persona_drift_bp: 7_000,
                drift_reason: Some("回复偏离基线".to_owned()),
                expect_guard: true,
            },
            DriftCase {
                persona_drift_bp: 8_500,
                drift_reason: Some("过度油滑偏离人格底色".to_owned()),
                expect_guard: true,
            },
        ],
        fatigue_cases: vec![
            FatigueCase {
                model: Some("normal".to_owned()),
                rule: Some("high".to_owned()),
                expected: Some("high".to_owned()),
            },
            FatigueCase {
                model: None,
                rule: Some("high".to_owned()),
                expected: Some("high".to_owned()),
            },
            FatigueCase {
                model: Some("low".to_owned()),
                rule: Some("high".to_owned()),
                expected: Some("high".to_owned()),
            },
            FatigueCase {
                model: Some("high".to_owned()),
                rule: Some("normal".to_owned()),
                expected: Some("high".to_owned()),
            },
            FatigueCase {
                model: Some("normal".to_owned()),
                rule: Some("low".to_owned()),
                expected: Some("low".to_owned()),
            },
        ],
        duplicate_style_groups: vec![
            DuplicateStyleGroup {
                name: "会话标题同义变体".to_owned(),
                variants: strings(&[
                    "会话标题控制在20字以内",
                    "会话标题控制在 20 字以内！",
                    "会话标题：控制在20字以内",
                ]),
            },
            DuplicateStyleGroup {
                name: "飞书排版同义变体".to_owned(),
                variants: strings(&[
                    "飞书通知排版分点且简洁",
                    "飞书通知排版分点且简洁。",
                    "飞书 通知 排版 分点 且 简洁",
                ]),
            },
            DuplicateStyleGroup {
                name: "结论先行同义变体".to_owned(),
                variants: strings(&["结论先行少寒暄", "结论先行，少寒暄！"]),
            },
        ],
        distinct_styles: strings(&[
            "会话标题控制在8字以内",
            "会话标题控制在12字以内",
            "会话标题控制在16字以内",
            "会话标题控制在24字以内",
            "少用寒暄",
            "少用表情包",
            "结论先行",
            "列表每条保持简短",
            "先问清楚需求再动手",
            "先查日志再下结论",
        ]),
        voice_style_tags: vec![
            Some("warm".to_owned()),
            None,
            Some("cheerful".to_owned()),
            None,
            Some("serious".to_owned()),
            Some("serious".to_owned()),
            None,
            Some("empathetic".to_owned()),
            None,
            Some("warm".to_owned()),
            None,
        ],
    }
}

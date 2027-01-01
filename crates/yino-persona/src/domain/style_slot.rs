//! 习得风格 `LEARNED_STYLE` 的结构化槽位、语义归一化与去重判据。
//!
//! 全部为零依赖纯函数：槽位由 `(category, scope, polarity)` 三元组确定，
//! 同槽位且 bigram Jaccard 达阈值或归一化后等价/包含时才允许合并。

use serde::{Deserialize, Serialize};

use crate::constants::STYLE_JACCARD_MERGE_THRESHOLD_BP;

/// 风格大类。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StyleCategory {
    /// 输出排版、标题与格式。
    Format,
    /// 语气、口吻与幽默。
    Tone,
    /// 长短、结论先后与分段。
    Delivery,
    /// 协作步骤与流程习惯。
    Workflow,
    /// 禁忌与红线。
    Boundary,
}

impl StyleCategory {
    /// 返回规范记号。
    #[must_use]
    pub const fn as_token(self) -> &'static str {
        match self {
            Self::Format => "format",
            Self::Tone => "tone",
            Self::Delivery => "delivery",
            Self::Workflow => "workflow",
            Self::Boundary => "boundary",
        }
    }

    /// 按规范记号解析；非法值返回 `None`。
    #[must_use]
    pub fn parse(token: &str) -> Option<Self> {
        match token.trim() {
            "format" => Some(Self::Format),
            "tone" => Some(Self::Tone),
            "delivery" => Some(Self::Delivery),
            "workflow" => Some(Self::Workflow),
            "boundary" => Some(Self::Boundary),
            _ => None,
        }
    }
}

/// 风格极性：偏好或禁忌。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StylePolarity {
    /// 倾向这样做。
    Prefer,
    /// 避免这样做。
    Avoid,
}

impl StylePolarity {
    /// 返回规范记号。
    #[must_use]
    pub const fn as_token(self) -> &'static str {
        match self {
            Self::Prefer => "prefer",
            Self::Avoid => "avoid",
        }
    }

    /// 按规范记号解析；非法值返回 `None`。
    #[must_use]
    pub fn parse(token: &str) -> Option<Self> {
        match token.trim() {
            "prefer" => Some(Self::Prefer),
            "avoid" => Some(Self::Avoid),
            _ => None,
        }
    }
}

/// 模型给出的风格槽位元数据（与评估器 `styleMeta` 字段对应的纯数据视图）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StyleMeta {
    /// 大类记号。
    pub category: String,
    /// 作用域记号（`global`、`channel:<name>` 或 `scene:<name>`）。
    pub scope: String,
    /// 极性记号（`prefer` 或 `avoid`）。
    pub polarity: String,
}

/// 一条习得风格的结构化槽位。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StyleSlot {
    /// 大类。
    pub category: StyleCategory,
    /// 作用域。
    pub scope: String,
    /// 极性。
    pub polarity: StylePolarity,
}

impl StyleSlot {
    /// 是否为 `scene:*` 场景槽位。
    #[must_use]
    pub fn is_scene(&self) -> bool {
        self.scope.starts_with("scene:")
    }
}

/// 校验 `scope` 是否为受控格式（`global` 或带非空前缀后缀的 `channel:` / `scene:`）。
#[must_use]
pub fn is_valid_scope(scope: &str) -> bool {
    let scope = scope.trim();
    if scope == "global" {
        return true;
    }
    let Some(suffix) = scope
        .strip_prefix("channel:")
        .or_else(|| scope.strip_prefix("scene:"))
    else {
        return false;
    };
    !suffix.is_empty()
        && suffix.chars().count() <= 48
        && suffix
            .chars()
            .all(|ch| ch.is_alphanumeric() || matches!(ch, '-' | '_' | '.'))
}

/// 归类习得风格：优先采纳合法的 `styleMeta` 字段，其余字段回退到确定性规则归类。
///
/// 关键词匹配前去除全部空白字符并小写，避免字间空格拆散中文词而落入不同槽位。
#[must_use]
pub fn classify_style(text: &str, hint: Option<&StyleMeta>) -> StyleSlot {
    let lower: String = text
        .chars()
        .filter(|ch| !ch.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect();
    let rule_scope = if contains_any(&lower, &["标题", "会话名", "title"]) {
        "scene:session_title".to_owned()
    } else if contains_any(&lower, &["飞书", "feishu", "lark"]) {
        "channel:feishu".to_owned()
    } else if contains_any(&lower, &["钉钉", "dingtalk"]) {
        "channel:dingtalk".to_owned()
    } else if contains_any(&lower, &["微信", "wechat"]) {
        "channel:wechat".to_owned()
    } else {
        "global".to_owned()
    };
    let rule_category = if contains_any(
        &lower,
        &[
            "标题",
            "排版",
            "格式",
            "表格",
            "markdown",
            "模板",
            "字号",
            "frontmatter",
        ],
    ) {
        StyleCategory::Format
    } else if contains_any(
        &lower,
        &[
            "语气", "口吻", "幽默", "温暖", "寒暄", "客套", "风格", "tone",
        ],
    ) {
        StyleCategory::Tone
    } else if contains_any(
        &lower,
        &[
            "太长",
            "太短",
            "简短",
            "结论先行",
            "啰嗦",
            "篇幅",
            "字数",
            "说重点",
            "简洁",
            "详细",
            "详略",
            "展开",
            "分段",
            "少废话",
            "concise",
            "brief",
        ],
    ) {
        StyleCategory::Delivery
    } else if contains_any(
        &lower,
        &[
            "先问",
            "步骤",
            "流程",
            "先确认",
            "确认后再",
            "顺序",
            "先跑",
            "先查",
            "先读",
            "workflow",
        ],
    ) {
        StyleCategory::Workflow
    } else if contains_any(&lower, &["不要", "禁止", "严禁", "别", "不准", "绝不"]) {
        StyleCategory::Boundary
    } else {
        StyleCategory::Format
    };
    let rule_polarity = if contains_any(
        &lower,
        &[
            "不要", "别再", "别用", "别写", "别改", "别把", "不准", "禁止", "严禁", "避免", "少用",
            "减少", "拒绝", "don't", "never", "avoid",
        ],
    ) {
        StylePolarity::Avoid
    } else {
        StylePolarity::Prefer
    };

    let category = hint
        .and_then(|meta| StyleCategory::parse(&meta.category))
        .unwrap_or(rule_category);
    let polarity = hint
        .and_then(|meta| StylePolarity::parse(&meta.polarity))
        .unwrap_or(rule_polarity);
    let scope = hint
        .map(|meta| meta.scope.trim())
        .filter(|scope| is_valid_scope(scope))
        .map_or(rule_scope, ToOwned::to_owned);
    StyleSlot {
        category,
        scope,
        polarity,
    }
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| haystack.contains(needle))
}

/// 风格正文归一化：去除全部空白、标点与符号（保留中英文与数字字母），统一小写。
#[must_use]
pub fn normalize_style_text(text: &str) -> String {
    text.chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn digit_tokens(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    for ch in text.chars() {
        if ch.is_ascii_digit() {
            current.push(ch);
        } else if !current.is_empty() {
            tokens.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn bigrams(normalized: &str) -> Vec<(char, char)> {
    let chars: Vec<char> = normalized.chars().collect();
    let mut out: Vec<(char, char)> = chars.windows(2).map(|pair| (pair[0], pair[1])).collect();
    out.sort_unstable();
    out.dedup();
    out
}

/// 归一化后字符二元组（bigram）集合的 Jaccard 相似度（基点 `0..=10_000`）。
#[must_use]
pub fn bigram_jaccard_bp(a: &str, b: &str) -> u32 {
    let left = bigrams(a);
    let right = bigrams(b);
    if left.is_empty() || right.is_empty() {
        return 0;
    }
    let (mut i, mut j, mut inter) = (0_usize, 0_usize, 0_u64);
    while i < left.len() && j < right.len() {
        if left[i] == right[j] {
            inter += 1;
            i += 1;
            j += 1;
        } else if left[i] < right[j] {
            i += 1;
        } else {
            j += 1;
        }
    }
    let union = (left.len() + right.len()) as u64 - inter;
    if union == 0 {
        return 0;
    }
    u32::try_from((inter * 10_000) / union).unwrap_or(0)
}

/// 判断两条同槽位风格是否表达同一偏好（仅在 `(category, scope, polarity)` 一致时调用）。
///
/// 数字序列不同的文本视为不同条目（避免「8 到 24 字」与「10 到 20 字」误合并）。
#[must_use]
pub fn is_same_style_semantic(a: &str, b: &str) -> bool {
    if digit_tokens(a) != digit_tokens(b) {
        return false;
    }
    let na = normalize_style_text(a);
    let nb = normalize_style_text(b);
    if na.is_empty() || nb.is_empty() {
        return false;
    }
    if na == nb {
        return true;
    }
    let min_contain_chars = 4_usize;
    if (na.chars().count() >= min_contain_chars && nb.contains(&na))
        || (nb.chars().count() >= min_contain_chars && na.contains(&nb))
    {
        return true;
    }
    bigram_jaccard_bp(&na, &nb) >= STYLE_JACCARD_MERGE_THRESHOLD_BP
}

#[cfg(test)]
#[path = "style_slot_tests.rs"]
mod tests;

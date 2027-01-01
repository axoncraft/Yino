//! 人格片段渲染。
//!
//! 稳定段分节顺序固定、字段顺序固定、换行统一，保证内容不变时字节不变；
//! 动态段只承载本轮读数，且硬性限制在体积预算内。

use crate::{
    constants::{
        CAUSE_RENDER_MAX_BYTES, DYNAMIC_RENDER_MAX_BYTES, GUARD_RENDER_MAX_BYTES,
        STABLE_RENDER_MAX_BYTES, STABLE_RENDER_SOFT_BYTES, STANCE_MAX_BYTES, TONE_HINT_MAX_BYTES,
    },
    domain::{expression_policy::ExpressionDirective, persona_core::PersonaCore},
    infrastructure::PublishedStyle,
};

/// 渲染稳定段正文（不含片段标记）。
///
/// 体积超限时按分节优先级收敛，顺序为：习得风格、场景规则、来路正文、特质与表达基线。
/// `IDENTITY` 与 `INVARIANTS` 永不截断：若二者本身已无法装进预算，宁可让整段超限，
/// 由调用方记录告警，也不静默截半最高优先级条款。
#[must_use]
pub fn render_stable(core: &PersonaCore, style: &PublishedStyle) -> String {
    let mut flags = StableSectionFlags {
        include_style: !style.entries.is_empty(),
        include_rules: !core.rules.is_empty(),
        include_support: true,
    };
    let mut backstory = core.backstory.trim().to_owned();

    loop {
        let text = assemble_stable(core, style, &backstory, flags);
        if text.len() <= STABLE_RENDER_MAX_BYTES {
            return text;
        }
        if flags.include_style {
            flags.include_style = false;
        } else if flags.include_rules {
            flags.include_rules = false;
        } else if !backstory.is_empty() {
            let overflow = text.len() - STABLE_RENDER_MAX_BYTES;
            let keep = backstory.len().saturating_sub(overflow + 8);
            backstory = truncate_to_bytes(&backstory, keep);
        } else if flags.include_support {
            flags.include_support = false;
        } else {
            // 只剩 IDENTITY 与 INVARIANTS：二者不得截断，原样返回并由调用方记日志。
            return text;
        }
    }
}

/// 稳定段是否超出硬上限；调用方据此记录告警。
#[must_use]
pub fn exceeds_hard_limit(text: &str) -> bool {
    text.len() > STABLE_RENDER_MAX_BYTES
}

#[derive(Debug, Clone, Copy)]
struct StableSectionFlags {
    include_style: bool,
    include_rules: bool,
    include_support: bool,
}

fn assemble_stable(
    core: &PersonaCore,
    style: &PublishedStyle,
    backstory: &str,
    flags: StableSectionFlags,
) -> String {
    let mut sections: Vec<String> = Vec::new();
    sections.push(format!(
        "[IDENTITY] name={} address={} role={}",
        core.identity.name, core.identity.address, core.identity.role
    ));
    sections.push(format!("[BACKSTORY]\n{backstory}"));
    sections.push(format!("[INVARIANTS]\n{}", bullet_list(&core.invariants)));
    if flags.include_support {
        sections.push(format!("[TRAITS] {}", core.traits.join("、")));
        sections.push(format!("[VOICE_BASELINE] {}", core.voice.render()));
    }
    if flags.include_rules {
        sections.push(format!("[SCENE_RULES]\n{}", rules_text(core)));
    }
    if flags.include_style {
        let mut ordered: Vec<&crate::infrastructure::StyleEntry> = style.entries.iter().collect();
        ordered.sort_by(|a, b| {
            (&a.category, &a.scope, &a.style_id).cmp(&(&b.category, &b.scope, &b.style_id))
        });
        let entries = ordered
            .into_iter()
            .map(|entry| format!("- {}", entry.text.trim()))
            .collect::<Vec<_>>()
            .join("\n");
        sections.push(format!(
            "[LEARNED_STYLE revision={}]\n{entries}",
            style.revision
        ));
    }
    sections.join("\n")
}

/// 按字节数判断是否越过软门槛，供装配方在不持有渲染字符串时复用。
#[must_use]
pub fn exceeds_soft_limit_len(bytes: usize) -> bool {
    bytes > STABLE_RENDER_SOFT_BYTES
}

/// 按字节数判断是否越过硬上限。
#[must_use]
pub fn exceeds_hard_limit_len(bytes: usize) -> bool {
    bytes > STABLE_RENDER_MAX_BYTES
}

/// 稳定段是否越过软门槛，用于在装配与诊断处提前预警。
#[must_use]
pub fn exceeds_soft_limit(text: &str) -> bool {
    text.len() > STABLE_RENDER_SOFT_BYTES
}
fn bullet_list(items: &[String]) -> String {
    items
        .iter()
        .map(|item| format!("- {}", item.trim()))
        .collect::<Vec<_>>()
        .join("\n")
}

fn rules_text(core: &PersonaCore) -> String {
    core.rules
        .iter()
        .map(|rule| {
            let mut condition = Vec::new();
            if let Some(mode) = rule.when.mode {
                condition.push(format!("mode={}", mode.as_token()));
            }
            if let Some(audience) = rule.when.audience {
                condition.push(format!("audience={}", audience.as_token()));
            }
            if let Some(user_affect) = rule.when.user_affect {
                condition.push(format!("user_affect={}", user_affect.as_token()));
            }
            if let Some(domain) = rule.when.domain {
                condition.push(format!("domain={}", domain.as_token()));
            }
            if let Some(fatigue_level) = rule.when.fatigue_level {
                condition.push(format!("fatigue_level={}", fatigue_level.as_token()));
            }
            let mut patch = Vec::new();
            if let Some(warmth) = rule.voice.warmth {
                patch.push(format!("warmth={warmth}"));
            }
            if let Some(formality) = rule.voice.formality {
                patch.push(format!("formality={formality}"));
            }
            if let Some(humor) = rule.voice.humor {
                patch.push(format!("humor={}", humor.as_token()));
            }
            if let Some(verbosity) = rule.voice.verbosity {
                patch.push(format!("verbosity={}", verbosity.as_token()));
            }
            format!("- when {} -> {}", condition.join(" "), patch.join(" "))
        })
        .collect::<Vec<_>>()
        .join("\n")
}
/// 渲染动态段正文（不含片段标记）。
///
/// 字段集固定为：模式、表达参数、行为姿态 `stance`、语气标签 `tone_hint`、原因与可选纠偏提示。
/// 各自由文本行按字节与字数双重预算收敛，保证群聊脱敏且总长不超体积与 token 预算。
#[must_use]
pub fn render_dynamic(directive: &ExpressionDirective) -> String {
    let mut lines = vec![
        format!("mode: {}", directive.mode.as_token()),
        format!("voice: {}", directive.voice.render()),
        format!(
            "stance: {}",
            clamp_field(&directive.stance, STANCE_MAX_BYTES, 60)
        ),
        format!(
            "tone_hint: {}",
            clamp_field(directive.tone_hint, TONE_HINT_MAX_BYTES, 16)
        ),
        format!(
            "cause: {}",
            clamp_field(&directive.cause, CAUSE_RENDER_MAX_BYTES, 36)
        ),
    ];
    if let Some(guard) = directive.guard.as_deref() {
        lines.push(format!(
            "guard: {}",
            clamp_field(guard, GUARD_RENDER_MAX_BYTES, 44)
        ));
    }

    let text = lines.join("\n");
    if text.len() > DYNAMIC_RENDER_MAX_BYTES {
        truncate_to_bytes(&text, DYNAMIC_RENDER_MAX_BYTES)
    } else {
        text
    }
}

/// 同时按字节与字符数截断文本（去首尾空白），绝不切断 UTF-8 字符边界。
fn clamp_field(text: &str, max_bytes: usize, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.len() <= max_bytes && trimmed.chars().count() <= max_chars {
        return trimmed.to_owned();
    }
    let mut out = String::new();
    for (count, ch) in trimmed.chars().enumerate() {
        if count >= max_chars || out.len() + ch.len_utf8() > max_bytes {
            break;
        }
        out.push(ch);
    }
    out
}

/// 按字节上限截断，且保证落在字符边界上。
fn truncate_to_bytes(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.to_owned();
    }
    let mut end = limit;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

#[cfg(test)]
#[path = "render_tests.rs"]
mod tests;

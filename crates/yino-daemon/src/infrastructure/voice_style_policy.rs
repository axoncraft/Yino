//! 语音合成 `style` 透传与复用判据的统一策略出口。
//!
//! 供流式 TTS 会话复用分支与离线评测门禁共同调用，确保评测验证的就是生产分支条件。

/// 单条 TTS 风格指令的最大字符数。
#[must_use]
pub fn max_voice_style_chars() -> usize {
    super::voice_tone::MAX_INSTRUCTION_CHARS
}

/// 把语气标签或语气头原文解析为 TTS 自然语言风格指令；非法或中性无描述时返回 `None`。
#[must_use]
pub fn resolve_voice_style_hint(raw: &str) -> Option<String> {
    super::voice_tone::resolve_style_hint(raw)
}

/// 统一短提示语（cue）的默认语气标签。
#[must_use]
pub fn default_cue_style(kind: &str) -> Option<&'static str> {
    super::gateway_voice_tts::cue_default_style(kind)
}

/// 判断下一段语音文本能否复用当前已建立的 TTS 会话（仅当目标 `style` 与当前一致时可续传）。
#[must_use]
pub fn tts_segment_style_reusable(
    active_style: &Option<String>,
    next_style: &Option<String>,
) -> bool {
    active_style == next_style
}

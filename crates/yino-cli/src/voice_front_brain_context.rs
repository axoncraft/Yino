//! 语音前脑消息装配：静态前缀稳定不变，人格动态姿态与记忆提示统一尾插。

use yino_agent_runtime::{AgentModelMessage, AgentModelToolCallMetadata, AgentRuntimeNoteKind};
use yino_daemon::{
    FrontBrainHandoffSnapshot, FrontBrainMessage, FrontBrainRole,
    format_front_brain_handoff_snapshot, format_front_brain_session_context_with_terms,
};
use yino_domain::ToolCallInput;

/// 按前缀缓存友好顺序组装前脑模型消息：
/// 1. 纯静态 `system`（人格 + 固定规则）；
/// 2. 当前绑定会话上下文（紧跟 `system`，不进 `system` 且同会话多轮前缀单调不变，供 Responses WS `strip_prefix` 增量续链）；
/// 3. 可选 `ConversationCheckpoint`（换窗后的窗口接续摘要）；
/// 4. 当前窗口单调追加的对话历史；
/// 5. 本轮用户语音输入；
/// 6. 尾部 `cache_excluded` 动态主会话异步委派快照；
/// 7. 尾部 `cache_excluded` 窗口预算预警注记。
pub(crate) fn build_model_messages(
    static_system_prompt: &str,
    session_id: &str,
    workspace_terms: &[String],
    checkpoint: Option<&str>,
    history: &[FrontBrainMessage],
    user_utterance: &str,
    active_handoffs: &[FrontBrainHandoffSnapshot],
    budget_warning: Option<&str>,
) -> Vec<AgentModelMessage> {
    let mut messages = Vec::with_capacity(history.len() + 8);
    messages.push(AgentModelMessage::context("system", static_system_prompt));
    if let Some(session_ctx) =
        format_front_brain_session_context_with_terms(session_id, workspace_terms)
    {
        messages.push(AgentModelMessage::injected_context("user", session_ctx));
    }
    if let Some(summary) = checkpoint.map(str::trim).filter(|value| !value.is_empty()) {
        messages.push(AgentModelMessage::conversation_checkpoint(summary));
    }
    for item in history {
        match item.role {
            FrontBrainRole::User => messages.push(AgentModelMessage::text("user", &item.content)),
            FrontBrainRole::Assistant => {
                let mut msg = AgentModelMessage::text("assistant", &item.content);
                if !item.tool_calls.is_empty() {
                    let calls = item
                        .tool_calls
                        .iter()
                        .map(|call| AgentModelToolCallMetadata {
                            id: call.id.clone(),
                            name: call.name.clone(),
                            input: ToolCallInput::Json(call.arguments.clone()),
                        })
                        .collect();
                    msg = msg.with_tool_calls(calls);
                }
                messages.push(msg);
            }
            FrontBrainRole::Tool => {
                let call_id = item.tool_call_id.as_deref().unwrap_or("call-unknown");
                messages.push(AgentModelMessage::tool_result(call_id, &item.content, true));
            }
        }
    }
    messages.push(AgentModelMessage::text("user", user_utterance));
    if let Some(snapshot) = format_front_brain_handoff_snapshot(active_handoffs) {
        messages.push(AgentModelMessage::injected_context("user", snapshot));
    }
    if let Some(warning) = budget_warning
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        messages.push(AgentModelMessage::runtime_note(
            AgentRuntimeNoteKind::PayloadBudgetGate,
            warning,
        ));
    }
    messages
}

/// 将本轮人格动态姿态尾段与低延迟记忆提示追加至消息尾部，绝不改动 `system` 前缀缓存。
pub(crate) fn append_voice_dynamic_tail(
    messages: &mut Vec<AgentModelMessage>,
    persona_tail: Option<&str>,
    recalled_memory: Option<&str>,
) {
    if let Some(tail) = persona_tail.map(str::trim).filter(|s| !s.is_empty()) {
        messages.push(AgentModelMessage::injected_context("user", tail.to_owned()));
    }
    if let Some(mem) = recalled_memory.map(str::trim).filter(|s| !s.is_empty()) {
        messages.push(AgentModelMessage::injected_context(
            "user",
            format!("[长期记忆提示]\n{mem}"),
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    fn sha256_hex(text: &str) -> String {
        hex::encode(Sha256::digest(text.as_bytes()))
    }

    #[test]
    fn voice_tail_append_keeps_static_system_hash_stable() {
        let static_prompt = "你是 Yino，保持清晰简洁。";
        let mut m1 = build_model_messages(static_prompt, "s1", &[], None, &[], "你好", &[], None);
        let mut m2 = m1.clone();
        append_voice_dynamic_tail(&mut m1, Some("[人格动态状态]\nmode: casual"), None);
        append_voice_dynamic_tail(
            &mut m2,
            Some("[人格动态状态]\nmode: incident"),
            Some("- 偏好简短"),
        );
        assert_eq!(sha256_hex(&m1[0].content), sha256_hex(&m2[0].content));
        assert!(
            m2.last()
                .is_some_and(|m| m.content.contains("[长期记忆提示]"))
        );
        assert!(m2[m2.len() - 2].content.contains("mode: incident"));
    }
}

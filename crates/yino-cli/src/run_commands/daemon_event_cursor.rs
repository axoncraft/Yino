//! Daemon durable event cursor replay 与 Interaction 过滤。

use serde::Deserialize;
use yino_protocol::wire::WireEventEnvelope;
#[cfg(test)]
use yino_protocol::wire::{
    WireAssistantMessage, WireCorrelationId, WireEventKind, WireSchemaVersion, WireSessionRef,
};
use yino_session::SessionEventRecord;

use super::daemon_subscription_recovery::{
    INTERACTION_INTERRUPTED_MESSAGE, rejected_interaction_message,
};

pub(super) const TURN_COMPLETED_EVENT: &str = "turn_completed";
pub(super) const WIRE_EVENT: &str = "wire_event";
const TURN_STATUS_FAILED: &str = "failed";
const TURN_STATUS_INTERRUPTED: &str = "interrupted";
#[cfg(test)]
const ASSISTANT_PART_ID: &str = "assistant:daemon-primary";
#[cfg(test)]
const ASSISTANT_MESSAGE_ID: &str = "assistant-message-final";
#[cfg(test)]
const ASSISTANT_CORRELATION_ID: &str = "assistant";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TurnCompletedPayload {
    #[serde(default)]
    response: String,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    failure: Option<TurnCompletedFailure>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TurnCompletedFailure {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    redacted_message: Option<String>,
    #[serde(default)]
    http_status: Option<u64>,
}

pub(super) fn collect_events(
    events: Vec<SessionEventRecord>,
    interaction_id: &str,
    cursor: &mut Option<yino_domain::ConsumerCursor>,
    wire_events: &mut Vec<WireEventEnvelope>,
    on_wire_event: &mut Option<&mut dyn FnMut(WireEventEnvelope)>,
) -> Result<Option<String>, String> {
    let mut response = None;
    for event in events {
        if cursor
            .as_ref()
            .is_some_and(|previous| event.cursor() == *previous)
        {
            continue;
        }
        *cursor = Some(event.cursor());
        match event.event_type.as_str() {
            WIRE_EVENT => {
                if !event_matches_interaction(&event, interaction_id) {
                    continue;
                }
                let wire = serde_json::from_str::<WireEventEnvelope>(&event.payload_json)
                    .map_err(|error| format!("解析 durable wire event 失败：{error}"))?;
                if let Some(observer) = on_wire_event.as_deref_mut() {
                    observer(wire.clone());
                }
                wire_events.push(wire);
            }
            TURN_COMPLETED_EVENT => {
                if !event_matches_interaction(&event, interaction_id) {
                    continue;
                }
                let completed =
                    serde_json::from_str::<TurnCompletedPayload>(&event.payload_json)
                        .map_err(|error| format!("解析 turn_completed 事件失败：{error}"))?;
                match completed.status.as_deref() {
                    Some(TURN_STATUS_FAILED) => {
                        return Err(format_failed_turn_message(
                            &completed.response,
                            completed.failure.as_ref(),
                        ));
                    }
                    Some(TURN_STATUS_INTERRUPTED) => {
                        return Err(interrupted_turn_message(&completed.response));
                    }
                    _ => response = Some(completed.response),
                }
            }
            _ => {}
        }
    }
    Ok(response)
}

/// 从一批 replay 事件中提取指定 Interaction 的失败终态详情（仅认 `status = "failed"`）。
pub(super) fn extract_rejected_reason_from_events(
    events: &[SessionEventRecord],
    interaction_id: &str,
) -> Option<String> {
    events.iter().rev().find_map(|event| {
        if event.event_type != TURN_COMPLETED_EVENT
            || !event_matches_interaction(event, interaction_id)
        {
            return None;
        }
        let completed = serde_json::from_str::<TurnCompletedPayload>(&event.payload_json).ok()?;
        (completed.status.as_deref() == Some(TURN_STATUS_FAILED))
            .then(|| format_failed_turn_message(&completed.response, completed.failure.as_ref()))
    })
}

fn format_failed_turn_message(response: &str, failure: Option<&TurnCompletedFailure>) -> String {
    let trimmed_response = response.trim();
    let detail = failure
        .and_then(|item| item.redacted_message.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let http_status = failure.and_then(|item| item.http_status);
    let code = failure
        .and_then(|item| item.code.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let mut tags = Vec::new();
    if let Some(status) = http_status {
        tags.push(format!("HTTP {status}"));
    }
    if let Some(code) = code {
        tags.push(code.to_owned());
    }

    if let Some(detail) = detail {
        if !tags.is_empty() {
            return format!("本轮执行未完成（{}）：{detail}", tags.join(" "));
        }
        return format!("本轮执行未完成：{detail}");
    }
    if !trimmed_response.is_empty() {
        let missing_tags: Vec<String> = tags
            .into_iter()
            .filter(|tag| !trimmed_response.contains(tag))
            .collect();
        if !missing_tags.is_empty() {
            return format!("{trimmed_response}（{}）", missing_tags.join(" "));
        }
        return trimmed_response.to_owned();
    }
    if !tags.is_empty() {
        return format!("本轮执行未完成（{}）", tags.join(" "));
    }
    rejected_interaction_message(None)
}

fn interrupted_turn_message(response: &str) -> String {
    let trimmed = response.trim();
    if trimmed.is_empty() {
        INTERACTION_INTERRUPTED_MESSAGE.to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn event_matches_interaction(event: &SessionEventRecord, interaction_id: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(&event.payload_json)
        .ok()
        .and_then(|payload| {
            payload
                .get("interactionId")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        })
        .is_some_and(|value| value == interaction_id)
}

#[cfg(test)]
pub(super) fn ensure_assistant_event(
    session_id: &str,
    response: &str,
    wire_events: &mut Vec<WireEventEnvelope>,
) {
    let has_assistant = wire_events
        .iter()
        .any(|event| matches!(event.kind, WireEventKind::AssistantMessage(_)));
    if has_assistant || response.trim().is_empty() {
        return;
    }
    let next_sequence = u64::try_from(wire_events.len())
        .unwrap_or(u64::MAX)
        .saturating_add(1);
    wire_events.push(WireEventEnvelope {
        schema_version: WireSchemaVersion::default(),
        event_id: WireCorrelationId(format!("{session_id}:{ASSISTANT_PART_ID}")),
        correlation_id: WireCorrelationId(ASSISTANT_CORRELATION_ID.to_owned()),
        session: WireSessionRef {
            session_id: session_id.to_owned(),
            run_id: None,
            parent_session_id: None,
        },
        sequence: next_sequence,
        recorded_at_ms: i64::try_from(yino_time::unix_now_ms()).unwrap_or(i64::MAX),
        kind: WireEventKind::AssistantMessage(WireAssistantMessage {
            part_id: ASSISTANT_PART_ID.to_owned(),
            message_id: ASSISTANT_MESSAGE_ID.to_owned(),
            content: response.to_owned(),
            delta: false,
        }),
    });
}

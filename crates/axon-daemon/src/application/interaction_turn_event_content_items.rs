//! 轮次可见内容项累积与终态标注。
//!
//! 索引页要还原多段助手回复与运行中追问，但不应为此在每次翻页时解压整轮事件日志。
//! 这里在事件 sink 流经帧时顺手累积非空 `userMessage`（排除开场输入）与 `assistantMessage`，
//! 仅在存在追问或多段回复时写入 `turn_completed.payload.contentItems`，常规单问单答零额外载荷。

use std::sync::Mutex;

use axon_session_runtime::RuntimeEvent;
use serde_json::{Value, json};

/// 单轮索引保留的可见内容项上限。
const CONTENT_ITEMS_MAX_ITEMS: usize = 32;
/// 单轮索引保留的可见内容总字符上限（与索引页正文上限同口径）。
const CONTENT_ITEMS_MAX_CHARS: usize = 16 * 1024;
/// 内存态累积缓冲扩容上限：超出后即时裁剪，避免超长轮次无限增长。
const ACCUMULATED_COMPACT_TRIGGER: usize = CONTENT_ITEMS_MAX_ITEMS * 2;

/// 单个可见内容项（内部带 `part_id` 用于增量合并与快照去重）。
#[derive(Debug, Clone)]
pub(super) struct RecordedContentItem {
    part_id: String,
    role: &'static str,
    text: String,
    at_ms: Option<u64>,
}

/// 按帧累积本轮可见内容项；跳过开场用户消息，避免与控制面 `inbox.content` 重复。
pub(super) fn observe(
    items: &Mutex<Vec<RecordedContentItem>>,
    interaction_id: &str,
    event: &RuntimeEvent,
) {
    // 零分配快路径：98% 以上的帧是工具结果、思考增量与用量帧，直接跳过 JSON 解析。
    if !event.payload_json.contains("\"assistantMessage\"")
        && !event.payload_json.contains("\"userMessage\"")
    {
        return;
    }
    let Ok(envelope) = serde_json::from_str::<Value>(&event.payload_json) else {
        return;
    };
    let Some(kind) = envelope.get("kind") else {
        return;
    };
    let Some(kind_type) = kind.get("type").and_then(Value::as_str) else {
        return;
    };
    let Some(payload) = kind.get("payload") else {
        return;
    };
    let part_id = payload
        .get("partId")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let content = payload
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let recorded_at_ms = envelope
        .get("recordedAtMs")
        .and_then(Value::as_u64)
        .filter(|value| *value > 0);

    let mut list = items
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    match kind_type {
        "userMessage" => {
            if part_id == format!("user:{interaction_id}") || content.trim().is_empty() {
                return;
            }
            upsert_snapshot(&mut list, part_id, "user", content, recorded_at_ms);
        }
        "assistantMessage" => {
            let is_delta = payload
                .get("delta")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if is_delta {
                if content.is_empty() {
                    return;
                }
                append_delta(&mut list, part_id, content, recorded_at_ms);
            } else {
                if content.trim().is_empty() {
                    return;
                }
                upsert_snapshot(&mut list, part_id, "assistant", content, recorded_at_ms);
            }
        }
        _ => return,
    }
    if list.len() > ACCUMULATED_COMPACT_TRIGGER {
        let compacted = compact_items(
            list.clone(),
            CONTENT_ITEMS_MAX_ITEMS,
            CONTENT_ITEMS_MAX_CHARS,
        );
        *list = compacted;
    }
}

/// 在终态 `turn_completed` 帧上按需写入 `contentItems`。
///
/// 仅当存在运行中追问、多段助手回复，或单段助手文本与终态 `response` 不一致时才写出；
/// 常规单问单答保持原载荷不变，零额外字节开销。
pub(super) fn annotate_terminal(
    items: &Mutex<Vec<RecordedContentItem>>,
    event: &RuntimeEvent,
) -> Result<RuntimeEvent, String> {
    let mut recorded: Vec<RecordedContentItem> = items
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .iter()
        .filter(|item| !item.text.trim().is_empty())
        .cloned()
        .collect();
    if recorded.is_empty() {
        return Ok(event.clone());
    }
    let mut payload: Value = serde_json::from_str(&event.payload_json)
        .map_err(|error| format!("解析终态载荷失败：{error}"))?;
    let Some(map) = payload.as_object_mut() else {
        return Ok(event.clone());
    };
    let final_response = map
        .get("response")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    let has_user = recorded.iter().any(|item| item.role == "user");
    let assistant_count = recorded
        .iter()
        .filter(|item| item.role == "assistant")
        .count();
    let single_matches_response = !has_user
        && assistant_count <= 1
        && recorded
            .first()
            .is_some_and(|item| item.text.trim() == final_response);
    if single_matches_response {
        return Ok(event.clone());
    }
    if !final_response.is_empty()
        && recorded
            .last()
            .is_none_or(|last| last.role != "assistant" || last.text.trim() != final_response)
    {
        recorded.push(RecordedContentItem {
            part_id: String::new(),
            role: "assistant",
            text: final_response.to_owned(),
            at_ms: None,
        });
    }
    let bounded = compact_items(recorded, CONTENT_ITEMS_MAX_ITEMS, CONTENT_ITEMS_MAX_CHARS);
    let serialized = bounded
        .into_iter()
        .map(|item| {
            let mut obj = serde_json::Map::new();
            obj.insert("role".to_owned(), Value::String(item.role.to_owned()));
            obj.insert("text".to_owned(), Value::String(item.text));
            if let Some(at_ms) = item.at_ms {
                obj.insert("atMs".to_owned(), json!(at_ms));
            }
            Value::Object(obj)
        })
        .collect::<Vec<_>>();
    map.insert("contentItems".to_owned(), Value::Array(serialized));
    let mut annotated = event.clone();
    annotated.payload_json =
        serde_json::to_string(&payload).map_err(|error| format!("序列化终态载荷失败：{error}"))?;
    Ok(annotated)
}

fn append_delta(
    list: &mut Vec<RecordedContentItem>,
    part_id: &str,
    delta: &str,
    at_ms: Option<u64>,
) {
    if !part_id.is_empty()
        && let Some(existing) = list
            .iter_mut()
            .rev()
            .find(|item| item.role == "assistant" && item.part_id == part_id)
    {
        existing.text.push_str(delta);
        if existing.at_ms.is_none() {
            existing.at_ms = at_ms;
        }
        return;
    }
    list.push(RecordedContentItem {
        part_id: part_id.to_owned(),
        role: "assistant",
        text: delta.to_owned(),
        at_ms,
    });
}

fn upsert_snapshot(
    list: &mut Vec<RecordedContentItem>,
    part_id: &str,
    role: &'static str,
    content: &str,
    at_ms: Option<u64>,
) {
    if !part_id.is_empty()
        && let Some(existing) = list
            .iter_mut()
            .rev()
            .find(|item| item.role == role && item.part_id == part_id)
    {
        existing.text = content.to_owned();
        if at_ms.is_some() {
            existing.at_ms = at_ms;
        }
        return;
    }
    list.push(RecordedContentItem {
        part_id: part_id.to_owned(),
        role,
        text: content.to_owned(),
        at_ms,
    });
}

/// 从尾部保留最新条目，确保最终回复永不被预算裁掉。
fn compact_items(
    items: Vec<RecordedContentItem>,
    max_items: usize,
    max_chars: usize,
) -> Vec<RecordedContentItem> {
    let mut kept = Vec::new();
    let mut used_chars = 0usize;
    for mut item in items.into_iter().rev() {
        if kept.len() >= max_items {
            break;
        }
        let len = item.text.chars().count();
        if kept.is_empty() {
            if len > max_chars {
                item.text = item.text.chars().take(max_chars).collect();
            }
            used_chars = item.text.chars().count();
            kept.push(item);
            continue;
        }
        if used_chars.saturating_add(len) > max_chars {
            break;
        }
        used_chars = used_chars.saturating_add(len);
        kept.push(item);
    }
    kept.reverse();
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(event_type: &str, payload: Value) -> RuntimeEvent {
        RuntimeEvent {
            event_type: event_type.to_owned(),
            payload_json: payload.to_string(),
        }
    }

    fn user_msg(interaction_id: &str, part_id: &str, content: &str, at_ms: u64) -> RuntimeEvent {
        event(
            "wire_event",
            json!({
                "interactionId": interaction_id,
                "recordedAtMs": at_ms,
                "kind": {
                    "type": "userMessage",
                    "payload": {
                        "partId": part_id,
                        "content": content,
                    }
                }
            }),
        )
    }

    fn assistant_msg(
        interaction_id: &str,
        part_id: &str,
        content: &str,
        delta: bool,
        at_ms: u64,
    ) -> RuntimeEvent {
        event(
            "wire_event",
            json!({
                "interactionId": interaction_id,
                "recordedAtMs": at_ms,
                "kind": {
                    "type": "assistantMessage",
                    "payload": {
                        "partId": part_id,
                        "content": content,
                        "delta": delta,
                    }
                }
            }),
        )
    }

    fn terminal(interaction_id: &str, response: &str) -> RuntimeEvent {
        event(
            "turn_completed",
            json!({
                "interactionId": interaction_id,
                "response": response,
            }),
        )
    }

    #[test]
    fn single_qa_matching_response_omits_content_items() {
        let items = Mutex::new(Vec::new());
        let iid = "i-single";
        observe(&items, iid, &user_msg(iid, "user:i-single", "你好", 10));
        observe(&items, iid, &assistant_msg(iid, "a1", "你好，", true, 20));
        observe(&items, iid, &assistant_msg(iid, "a1", "先生。", true, 21));
        let out = annotate_terminal(&items, &terminal(iid, "你好，先生。")).expect("标注");
        let parsed: Value = serde_json::from_str(&out.payload_json).expect("解析");
        assert!(parsed.get("contentItems").is_none());
    }

    #[test]
    fn delta_then_snapshot_dedups_and_preserves_steer_order() {
        let items = Mutex::new(Vec::new());
        let iid = "i-multi";
        observe(&items, iid, &user_msg(iid, "user:i-multi", "开场问题", 10));
        observe(&items, iid, &assistant_msg(iid, "a1", "先查", true, 20));
        observe(
            &items,
            iid,
            &assistant_msg(iid, "a1", "先查日志", false, 22),
        );
        observe(&items, iid, &user_msg(iid, "steer:1", "顺便看内存", 30));
        observe(
            &items,
            iid,
            &event(
                "wire_event",
                json!({
                    "interactionId": iid,
                    "kind": { "type": "toolResult", "payload": { "output": "ignored" } }
                }),
            ),
        );
        observe(
            &items,
            iid,
            &assistant_msg(iid, "a2", "已确认根因", false, 40),
        );
        let out = annotate_terminal(&items, &terminal(iid, "已确认根因")).expect("标注");
        let parsed: Value = serde_json::from_str(&out.payload_json).expect("解析");
        assert_eq!(
            parsed["contentItems"],
            json!([
                { "role": "assistant", "text": "先查日志", "atMs": 22 },
                { "role": "user", "text": "顺便看内存", "atMs": 30 },
                { "role": "assistant", "text": "已确认根因", "atMs": 40 }
            ])
        );
    }

    #[test]
    fn tool_result_and_empty_frames_are_skipped_and_tail_is_preserved() {
        let items = Mutex::new(Vec::new());
        let iid = "i-cap";
        let tool_ev = event(
            "wire_event",
            json!({
                "interactionId": iid,
                "kind": { "type": "toolResult", "payload": { "output": "assistantMessage" } }
            }),
        );
        observe(&items, iid, &tool_ev);
        assert!(items.lock().unwrap().is_empty());

        for idx in 0..40 {
            observe(
                &items,
                iid,
                &assistant_msg(
                    iid,
                    &format!("a-{idx}"),
                    &format!("段-{idx}-{}", "x".repeat(600)),
                    false,
                    100 + idx,
                ),
            );
        }
        let final_text = format!("段-39-{}", "x".repeat(600));
        let out = annotate_terminal(&items, &terminal(iid, &final_text)).expect("标注");
        let parsed: Value = serde_json::from_str(&out.payload_json).expect("解析");
        let list = parsed["contentItems"]
            .as_array()
            .expect("contentItems 数组");
        assert!(list.len() <= CONTENT_ITEMS_MAX_ITEMS);
        let total_chars: usize = list
            .iter()
            .map(|v| v["text"].as_str().unwrap_or_default().chars().count())
            .sum();
        assert!(total_chars <= CONTENT_ITEMS_MAX_CHARS);
        assert_eq!(
            list.last().unwrap()["text"].as_str(),
            Some(final_text.as_str())
        );
    }

    #[test]
    fn mismatch_with_final_response_appends_final_response() {
        let items = Mutex::new(Vec::new());
        let iid = "i-mismatch";
        observe(
            &items,
            iid,
            &assistant_msg(iid, "a1", "过程叙述", false, 10),
        );
        let out = annotate_terminal(&items, &terminal(iid, "最终结论")).expect("标注");
        let parsed: Value = serde_json::from_str(&out.payload_json).expect("解析");
        assert_eq!(
            parsed["contentItems"],
            json!([
                { "role": "assistant", "text": "过程叙述", "atMs": 10 },
                { "role": "assistant", "text": "最终结论" }
            ])
        );
    }
}

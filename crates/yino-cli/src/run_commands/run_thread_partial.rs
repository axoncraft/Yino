//! 中途落盘：同一条 active turn 的新增历史 item 直接追加进 Thread 事件流。
//!
//! 一轮可能跨多次落盘（起跑、工具回执结算、终态）。这里只补「新增或内容已变」的 item，
//! 轮次保持 Active：终态由收口路径单独写入，中途落盘不得替它收口。
//!
//! 读侧只走尾部：现有 item 从 thread 尾部投影得到，不整条读历史。尾部没覆盖到本轮
//! 起跑事件（超长轮次或预算不足）时才回退整条读，保证正确性优先。

use std::path::Path;

use yino_session::{JsonlThreadEventStore, ThreadEventStoreError, ThreadService, TurnStatus};

use super::run_session_store::{RunSessionRecord, resolved_yino_root};

/// 并发写插队导致序号冲突时，最多重读激活快照并重算待追加内容几次。
const PARTIAL_SEQUENCE_RETRY_LIMIT: usize = 3;

/// 把已有 active turn 的新增历史 item 追加进 Thread。
///
/// Thread 还不存在时退回「起跑」路径：真实链路里起跑一定先于结算，这里只兜底
/// 崩溃恢复场景，不改变正常语义。
///
/// 序号冲突（期间其它路径追加过事件）不是失败：重读激活快照、重算待追加 item 后再试；
/// 本轮已收口时直接返回成功，不得把收口的轮次重新打开。
pub(super) fn mirror_session_partial(
    config_path: &Path,
    record: &RunSessionRecord,
) -> Result<(), String> {
    let root = resolved_yino_root(config_path)?;
    let service = ThreadService::new(JsonlThreadEventStore);
    let turn = super::run_thread_store::turn_from_record(record, 0)?;
    let mut last_conflict = None;
    for _ in 0..PARTIAL_SEQUENCE_RETRY_LIMIT {
        let Ok(activation) = service.read_thread_activation(&root, &record.thread_id) else {
            return super::run_thread_store::mirror_session_started(config_path, record)
                .map(|_| ());
        };
        if !activation.exists {
            return super::run_thread_store::mirror_session_started(config_path, record)
                .map(|_| ());
        }
        // 本轮不在 active 位：已收口就什么都不做（不得 reopen），还没起跑才走起跑路径。
        if activation.active_turn_id.as_deref() != Some(turn.turn_id.as_str()) {
            if activation.last_turn_id.as_deref() == Some(turn.turn_id.as_str()) {
                return Ok(());
            }
            return super::run_thread_store::mirror_session_started(config_path, record)
                .map(|_| ());
        }
        let existing = match super::run_thread_tail::active_turn_items(
            config_path,
            &record.thread_id,
            &turn.turn_id,
        )? {
            Some(items) => items,
            None => {
                // 尾部不足以覆盖本轮起跑：回退整条读，绝不在缺少现状时盲目追加。
                let detail = service.read_thread(&root, &record.thread_id)?;
                let active = detail
                    .turns
                    .iter()
                    .find(|value| value.turn_id == turn.turn_id)
                    .ok_or_else(|| "thread 缺少待追加的 active turn".to_owned())?;
                active.history_items.clone()
            }
        };
        let items = super::run_thread_store::pending_turn_items(&existing, &turn.history_items);
        if items.is_empty() {
            return Ok(());
        }
        let mut append = turn.clone();
        append.status = TurnStatus::Active;
        append.completed_at_ms = None;
        append.interrupted_at_ms = None;
        match service.append_turn_items_at_sequence(
            &root,
            &record.thread_id,
            append.turn_id.clone(),
            items,
            record.created_at_ms,
            activation.next_sequence,
        ) {
            Ok(()) => return Ok(()),
            Err(ThreadEventStoreError::SequenceConflict { expected, actual }) => {
                last_conflict = Some(format!(
                    "thread event sequence conflict: expected={expected} actual={actual}"
                ));
            }
            Err(error) => return Err(error.into()),
        }
    }
    Err(last_conflict.unwrap_or_else(|| "partial 落盘在多次序号冲突重试后仍未成功".to_owned()))
}

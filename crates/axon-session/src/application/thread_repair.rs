//! Thread 侧未收口轮次的修复入口。
//!
//! 与用户主动中断分开：中断只写终态，修复会先把崩溃时半截的工具调用补成「结果未知」
//! 的回执，再与终态放进同一条事件里原子落地，历史因此重新平衡。
//!
//! 独立成文是因为 `thread_service` 已经贴着单文件行数上限，而这部分与主服务只共享
//! `append_at_sequence` 一个内部原语。

use std::path::Path;

use super::THREAD_EVENT_SCHEMA_VERSION;
use super::thread_service::{InterruptTurnCommand, ThreadService};
use crate::domain::{ThreadDetail, ThreadEvent, ThreadEventRecord, ThreadHistoryItem};
use crate::ports::ThreadEventStore;

/// 修复未收口轮次的命令。
#[derive(Debug, Clone)]
pub struct RepairOpenTurnsCommand {
    /// Thread ID。
    pub thread_id: String,
    /// 记录时间。
    pub recorded_at_ms: u64,
}

/// 修复结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TurnRepairOutcome {
    /// 历史已经平衡，本次没有写入。
    Balanced,
    /// 已收口，并补齐了合成的工具结果。
    Repaired {
        /// 被收口的轮次，按发现顺序排列。
        turn_ids: Vec<String>,
        /// 补合成的工具结果条数。
        synthetic_results: usize,
    },
}

impl<S> ThreadService<S>
where
    S: ThreadEventStore,
{
    /// 带序号校验的追加：仅在当前末尾序号正好是 `sequence - 1` 时写入。
    ///
    /// 修复类低频路径用它避免「先读末尾再写」之间被并发写插队，把两条记录落成同一
    /// 序号。热路径仍走 `append_at_sequence`，不为多数情况付全量读的代价。
    pub(super) fn append_with_expected_sequence(
        &self,
        root: &Path,
        thread_id: &str,
        sequence: u64,
        recorded_at_ms: u64,
        event: ThreadEvent,
    ) -> Result<(), String> {
        let record = ThreadEventRecord {
            schema_version: THREAD_EVENT_SCHEMA_VERSION,
            thread_id: thread_id.to_owned(),
            sequence,
            recorded_at_ms,
            event,
        };
        self.store
            .append_at_expected_sequence(root, &record, sequence.saturating_sub(1))
            .map_err(String::from)
    }

    /// 将 active turn 标记为中断，并补齐崩溃遗留的半截工具调用。
    ///
    /// 与 `repair_open_turns` 的区别：这条是「有人主动中断」的语义，没有 active turn
    /// 时报错是正确的；修复入口则把「本来就干净」当作成功。
    pub fn interrupt_turn(&self, root: &Path, command: InterruptTurnCommand) -> Result<(), String> {
        let activation = self
            .store
            .read_thread_activation(root, &command.thread_id)?;
        let Some(active_turn_id) = activation.active_turn_id else {
            return Err("thread 没有可中断的 active turn".to_owned());
        };
        if active_turn_id != command.turn_id {
            return Err("中断 turn_id 与 active turn 不匹配".to_owned());
        }
        // 中断时把半截的工具调用一并补成「结果未知」：否则这条调用永远没有结果，
        // 下一轮装配仍会把悬空的 tool_call 发给 provider。
        let synthetic = self
            .read_thread(root, &command.thread_id)
            .ok()
            .and_then(|detail| {
                detail
                    .turns
                    .iter()
                    .find(|turn| turn.turn_id == command.turn_id)
                    .map(crate::domain::turn_repair::synthetic_tool_results)
            })
            .unwrap_or_default();
        self.append_at_sequence(
            root,
            &command.thread_id,
            activation.next_sequence,
            command.recorded_at_ms,
            ThreadEvent::TurnInterrupted {
                turn_id: command.turn_id,
                appended_items: synthetic,
            },
        )
    }

    /// 修复全部未收口轮次。
    ///
    /// 判据来自日志自身的结构：仍是 `Active`，就说明写它的进程没有走到收口。
    /// 收口**全部**残留而不是只收尾部：此前只修尾部一条，历史上更早留下的 Active 永远
    /// 清不掉，`start_turn` 随后一直拒绝，会话表现为「重发也起不来」。
    /// 已经平衡时返回 `Balanced` 且零写入，因此可重复调用。
    pub fn repair_open_turns(
        &self,
        root: &Path,
        command: RepairOpenTurnsCommand,
    ) -> Result<TurnRepairOutcome, String> {
        self.repair_open_turns_with_detail(root, command)
            .map(|(outcome, _)| outcome)
    }

    /// 同 [`Self::repair_open_turns`]，并把本次读取到的投影一并返回。
    ///
    /// 第二项无论是否发生写入都带回本次读取的投影（修复写入已按同一投影规则套用），
    /// 调用方无需为了拿到最新状态再付一次全量重读；线程不存在且没有未完成写入时为
    /// `None`。追加的期望序号直接取本次读取末尾序号 + 1，避免读后再取快照被并发写插队。
    pub fn repair_open_turns_with_detail(
        &self,
        root: &Path,
        command: RepairOpenTurnsCommand,
    ) -> Result<(TurnRepairOutcome, Option<ThreadDetail>), String> {
        let events = self.store.read_thread(root, &command.thread_id)?;
        if events.is_empty() {
            if self.store.has_unfinished_write(root, &command.thread_id) {
                return Err(format!(
                    "thread {} 存在无法清理的未完成重写",
                    command.thread_id
                ));
            }
            return Ok((TurnRepairOutcome::Balanced, None));
        }
        let tail_sequence = events
            .iter()
            .map(|record| record.sequence)
            .max()
            .unwrap_or(0);
        let mut detail = super::project_threads(&events)
            .into_iter()
            .find(|detail| detail.thread.thread_id.as_str() == command.thread_id.as_str())
            .ok_or_else(|| format!("未找到 thread：{}", command.thread_id))?;
        let open = crate::domain::turn_repair::open_turns(&detail.turns);
        if open.is_empty() {
            return Ok((TurnRepairOutcome::Balanced, Some(detail)));
        }
        let mut next_sequence = tail_sequence.saturating_add(1);
        let mut turn_ids = Vec::with_capacity(open.len());
        let mut synthetic_results = 0_usize;
        let mut closed: Vec<(String, Vec<ThreadHistoryItem>)> = Vec::with_capacity(open.len());
        for turn in open {
            let synthetic = crate::domain::turn_repair::synthetic_tool_results(turn);
            synthetic_results += synthetic.len();
            // 走带序号校验的追加：收口与「用户重新开始一轮」可能并发，普通追加会让两条
            // 记录落成同一序号，投影时同时生效，反而制造出两个 active 轮。
            let turn_id = turn.turn_id.clone();
            self.append_with_expected_sequence(
                root,
                &command.thread_id,
                next_sequence,
                command.recorded_at_ms,
                ThreadEvent::TurnInterrupted {
                    turn_id: turn_id.clone(),
                    appended_items: synthetic.clone(),
                },
            )?;
            next_sequence = next_sequence.saturating_add(1);
            turn_ids.push(turn_id.clone());
            closed.push((turn_id, synthetic));
        }
        // 磁盘上的新状态由投影规则推出；这里用同一套规则把收口结果套到内存投影上，
        // 保证返回的 detail 与重新全量读盘得到的完全一致。
        for (turn_id, synthetic) in &closed {
            for turn in detail
                .turns
                .iter_mut()
                .filter(|turn| &turn.turn_id == turn_id)
            {
                crate::domain::turn_normalize::apply_turn_interrupted(
                    turn,
                    command.recorded_at_ms,
                    synthetic,
                );
            }
        }
        detail.thread.status = crate::domain::ThreadStatus::Idle;
        detail.thread.updated_at_ms = command.recorded_at_ms;
        Ok((
            TurnRepairOutcome::Repaired {
                turn_ids,
                synthetic_results,
            },
            Some(detail),
        ))
    }
}

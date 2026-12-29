//! Thread 尾部读取：只取最近若干字节的事件，供「只要最新几轮」的读路径使用。
//!
//! 为什么需要它：thread 是 append-only JSONL，`read_thread` 会把整条历史读进内存。
//! 中途落盘、反思提示、轮序、最近 N 轮信号与用量增量投影都只需要尾部，按整条读会让
//! 这些「每轮一次」的路径退化成 O(历史)。尾部读取有明确字节预算，并在预算不足以覆盖
//! 调用方所需水位时如实报告「不完整」，由调用方决定是否回退全量读。

use std::path::Path;

use crate::domain::ThreadEventRecord;
use crate::infrastructure::jsonl_store::JsonlThreadEventStore;

/// 一次尾部读取的结果。
#[derive(Debug, Clone, Default)]
pub struct ThreadTailRead {
    /// 读到的记录，按事件顺序升序。
    pub records: Vec<ThreadEventRecord>,
    /// 是否覆盖了整条 thread（`true` 表示没有截断）。
    pub complete: bool,
}

impl JsonlThreadEventStore {
    /// 读取指定 thread 末分片的元数据指纹 `(分片数, 末分片长度, 末分片修改时间纳秒)`。
    ///
    /// 只做一次目录扫描与 `stat`，不读正文，供上层缓存 `latest_turn_facts` 的 4 MiB 尾窗回源结果。
    #[must_use]
    pub fn thread_tail_stamp(root: &Path, thread_id: &str) -> Option<(usize, u64, u128)> {
        let paths = Self::thread_shard_paths(root, thread_id).ok()?;
        let last = paths.last()?;
        let meta = std::fs::metadata(last).ok()?;
        let mtime_ns = meta
            .modified()
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |elapsed| elapsed.as_nanos());
        Some((paths.len(), meta.len(), mtime_ns))
    }

    /// 读取第一条分片（含 `ThreadStarted` 的会话头），用于补全 settings 与父子关系。
    pub fn read_thread_head(
        &self,
        root: &Path,
        thread_id: &str,
    ) -> Result<Vec<ThreadEventRecord>, String> {
        let paths = Self::thread_shard_paths(root, thread_id)?;
        match paths.first() {
            Some(path) => Self::read_file_public(root, path),
            None => Ok(Vec::new()),
        }
    }

    /// 从尾部向前读取，直到用满 `max_bytes` 或读完所有分片。
    ///
    /// 分片自身不超过 8 MiB，因此正常会话（末分片即最近活动）一次读就够了。尾行撕裂
    /// 时先受锁截断再重读一次：否则这一轮既读不到也写不进（写路径要先取序号）。
    pub fn read_thread_tail(
        &self,
        root: &Path,
        thread_id: &str,
        max_bytes: u64,
    ) -> Result<ThreadTailRead, String> {
        match self.read_thread_tail_unrepaired(root, thread_id, max_bytes) {
            Ok(read) => Ok(read),
            Err(error) => {
                Self::repair_torn_tail(root, thread_id)?;
                self.read_thread_tail_unrepaired(root, thread_id, max_bytes)
                    .map_err(|_| error)
            }
        }
    }

    fn read_thread_tail_unrepaired(
        &self,
        root: &Path,
        thread_id: &str,
        max_bytes: u64,
    ) -> Result<ThreadTailRead, String> {
        let paths = Self::thread_shard_paths(root, thread_id)?;
        if paths.is_empty() {
            return Ok(ThreadTailRead::default());
        }
        let mut budget = max_bytes;
        let mut chunks = Vec::<Vec<u8>>::new();
        let mut complete = true;
        for path in paths.iter().rev() {
            if budget == 0 {
                complete = false;
                break;
            }
            let size = std::fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
            if size <= budget {
                let bytes = std::fs::read(path).map_err(|_| "无法读取 thread 事件".to_owned())?;
                budget = budget.saturating_sub(size);
                chunks.push(bytes);
                continue;
            }
            // 预算不足一个分片：只取末尾 budget 字节，并丢弃第一行（可能是半行）。
            let bytes = Self::read_file_tail_bytes(path, budget)?;
            budget = 0;
            complete = false;
            chunks.push(trim_partial_head(bytes));
        }
        chunks.reverse();
        let joined = chunks.concat();
        let records = Self::parse_lines_public(root, &joined)?;
        Ok(ThreadTailRead { records, complete })
    }

    fn read_file_tail_bytes(path: &Path, budget: u64) -> Result<Vec<u8>, String> {
        use std::io::{Read as _, Seek as _, SeekFrom};
        let mut file = std::fs::File::open(path).map_err(|_| "无法读取 thread 事件".to_owned())?;
        let size = file
            .metadata()
            .map_err(|_| "无法读取 thread 事件".to_owned())?
            .len();
        let start = size.saturating_sub(budget);
        file.seek(SeekFrom::Start(start))
            .map_err(|_| "无法读取 thread 事件".to_owned())?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)
            .map_err(|_| "无法读取 thread 事件".to_owned())?;
        Ok(bytes)
    }

    fn read_file_public(root: &Path, path: &Path) -> Result<Vec<ThreadEventRecord>, String> {
        let bytes = std::fs::read(path).map_err(|_| "无法读取 thread 事件".to_owned())?;
        Self::parse_lines_public(root, &bytes)
    }

    fn parse_lines_public(root: &Path, bytes: &[u8]) -> Result<Vec<ThreadEventRecord>, String> {
        let mut records = Vec::new();
        for raw_line in bytes.split(|byte| *byte == b'\n') {
            let raw_line = raw_line.strip_suffix(b"\r").unwrap_or(raw_line);
            if raw_line.is_empty() {
                continue;
            }
            let record = Self::decode_record_line(root, raw_line)
                .map_err(|error| format!("thread 事件行无效：{error}"))?;
            records.push(record);
        }
        Ok(records)
    }
}

/// 丢掉被截断的第一行。
fn trim_partial_head(bytes: Vec<u8>) -> Vec<u8> {
    match bytes.iter().position(|byte| *byte == b'\n') {
        Some(index) => bytes[index.saturating_add(1)..].to_vec(),
        None => Vec::new(),
    }
}
impl JsonlThreadEventStore {
    /// 读取整条 thread；尾行撕裂时先受锁截断再重读一次。
    ///
    /// 撕裂尾行（崩溃或断电留下半行）会让解析整体失败；写路径分配序号前必须先读，若读
    /// 失败就永远走不到会截断尾行的 `repair_tail`，会话因此既不能恢复也不能继续。
    pub(crate) fn read_thread_full(
        root: &Path,
        thread_id: &str,
    ) -> Result<Vec<crate::domain::ThreadEventRecord>, String> {
        match Self::read_thread_full_unrepaired(root, thread_id) {
            Ok(records) => Ok(records),
            Err(error) => {
                Self::repair_torn_tail(root, thread_id)?;
                Self::read_thread_full_unrepaired(root, thread_id).map_err(|_| error)
            }
        }
    }

    fn read_thread_full_unrepaired(
        root: &Path,
        thread_id: &str,
    ) -> Result<Vec<crate::domain::ThreadEventRecord>, String> {
        let mut records = Vec::new();
        for path in Self::thread_shard_paths(root, thread_id)? {
            records.extend(Self::read_file_public(root, &path)?);
        }
        // 重写与删除旧分片之间崩溃时，同一序号可能出现两次：按序号稳定去重，
        // 排在前面（新分片）的那条胜出，避免重复轮次进入模型历史。
        records.sort_by_key(|record| record.sequence);
        records.dedup_by_key(|record| record.sequence);
        Ok(records)
    }
}

/// 反向尾扫是否已经能确定激活状态：碰到线程起点/检查点，或已确认没有未收口轮次。
pub(crate) fn activation_settled(reverse_records: &[ThreadEventRecord]) -> bool {
    use crate::domain::{ThreadEvent, TurnStatus};
    let mut pending = 0_i64;
    let mut saw_boundary = false;
    for record in reverse_records {
        let mut boundary = false;
        match &record.event {
            ThreadEvent::ThreadStarted { .. } | ThreadEvent::ThreadCheckpoint { .. } => {
                // 线程起点与检查点自带完整状态边界，其后的记录按顺序叠加即可收敛，
                // 不必再往前回扫（否则检查点后带收口事件时会被迫退化成全量读）。
                return true;
            }
            ThreadEvent::TurnStarted { .. } => {
                pending -= 1;
                boundary = true;
            }
            ThreadEvent::TurnCompleted { turn } => {
                if turn.status == TurnStatus::Active {
                    pending -= 1;
                } else {
                    pending += 1;
                }
                boundary = true;
            }
            ThreadEvent::TurnFailed { .. } | ThreadEvent::TurnInterrupted { .. } => {
                pending += 1;
                boundary = true;
            }
            _ => {}
        }
        // 只在轮次边界上才允许提前收口：尾部的 items 追加、命名等记录本身不能证明
        // 「前面没有未收口轮次」，在它们上面停下会漏掉跨分片的活动轮次。
        if boundary {
            saw_boundary = true;
        }
        if boundary && pending <= 0 {
            return true;
        }
    }
    saw_boundary && pending <= 0
}

#[cfg(test)]
mod tests {
    use super::activation_settled;
    use crate::domain::{
        ThreadEvent, ThreadEventRecord, ThreadSettings, ThreadSource, Turn, TurnStatus,
    };

    fn record(sequence: u64, event: ThreadEvent) -> ThreadEventRecord {
        ThreadEventRecord {
            schema_version: crate::application::THREAD_EVENT_SCHEMA_VERSION,
            thread_id: "thread-tail-test".to_owned(),
            sequence,
            recorded_at_ms: sequence,
            event,
        }
    }

    fn active_turn(sequence: u64) -> ThreadEventRecord {
        record(
            sequence,
            ThreadEvent::TurnStarted {
                turn: Turn {
                    turn_id: "turn-1".to_owned(),
                    sequence: 0,
                    status: TurnStatus::Active,
                    history_items: Vec::new(),
                    token_usage_json: None,
                    started_at_ms: sequence,
                    completed_at_ms: None,
                    interrupted_at_ms: None,
                    failure: None,
                },
            },
        )
    }

    fn interrupted(sequence: u64) -> ThreadEventRecord {
        record(
            sequence,
            ThreadEvent::TurnInterrupted {
                turn_id: "turn-1".to_owned(),
                appended_items: Vec::new(),
            },
        )
    }

    #[test]
    fn tail_without_turn_boundary_never_settles_early() {
        // 尾部只有命名等非轮次记录时，不能证明前面没有跨分片的活动轮次。
        let reverse = vec![record(3, ThreadEvent::ThreadNamed { name: None })];
        assert!(!activation_settled(&reverse));
    }

    #[test]
    fn started_anchor_settles_even_with_trailing_terminal() {
        let anchor = record(
            0,
            ThreadEvent::ThreadStarted {
                session_root_id: "thread-tail-test".to_owned(),
                parent_thread_id: None,
                forked_from_thread_id: None,
                source: ThreadSource::CliRun,
                ephemeral: false,
                settings: ThreadSettings {
                    cwd: ".".to_owned(),
                    provider: "local".to_owned(),
                    model: "small".to_owned(),
                    selected_skill_name: None,
                },
            },
        );
        let reverse = vec![interrupted(2), active_turn(1), anchor];
        assert!(activation_settled(&reverse), "遇到线程起点即可收敛");
    }

    #[test]
    fn start_and_terminal_pair_settles_without_full_scan() {
        let reverse = vec![interrupted(2), active_turn(1)];
        assert!(activation_settled(&reverse));
        let newest_active = vec![active_turn(3)];
        assert!(activation_settled(&newest_active));
    }

    #[test]
    fn checkpoint_settles_even_after_unmatched_terminal() {
        let checkpoint = record(
            1,
            ThreadEvent::ThreadCheckpoint {
                detail: crate::domain::ThreadDetail {
                    thread: crate::domain::Thread {
                        thread_id: "thread-tail-test".to_owned(),
                        session_root_id: "thread-tail-test".to_owned(),
                        parent_thread_id: None,
                        forked_from_thread_id: None,
                        name: None,
                        status: crate::domain::ThreadStatus::Idle,
                        source: ThreadSource::CliRun,
                        ephemeral: false,
                        settings: ThreadSettings {
                            cwd: ".".to_owned(),
                            provider: "local".to_owned(),
                            model: "small".to_owned(),
                            selected_skill_name: None,
                        },
                        child_origin: None,
                        created_at_ms: 0,
                        updated_at_ms: 0,
                        archived_at_ms: None,
                    },
                    turns: Vec::new(),
                    compacted_history: None,
                    folded_tool_call_ids: std::collections::BTreeSet::new(),
                },
            },
        );
        let reverse = vec![interrupted(2), checkpoint];
        assert!(
            activation_settled(&reverse),
            "检查点自带完整状态，后面的收口事件无需再回扫更早分片"
        );
    }
}

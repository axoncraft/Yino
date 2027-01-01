//! 可复用写句柄：短暂取锁追加、释放锁后在锁外落盘屏障，并与磁盘重新对齐。

use super::*;

impl EventLogWriter {
    /// 以「可复用」方式打开：校验完成后立即释放排他锁。
    ///
    /// 常驻写者用它在建句柄时付一次完整校验（撕裂尾修复、索引加载、尾号核对），
    /// 之后每次追加由 [`Self::append_batch_reusing`] 短暂取锁。锁仍然只覆盖一次追加，
    /// 因此多进程之间「先到先写、后到按尾号校验」的语义与一次性句柄完全一致。
    pub(crate) fn open_reusable(
        log: &EventLog,
        expected_next: u64,
        created_at_ms: u64,
        generation: u64,
    ) -> Result<Self, EventLogError> {
        let mut writer = Self::open_at(log, expected_next, created_at_ms)?;
        writer.generation = generation;
        writer.release_lock();
        Ok(writer)
    }

    /// 释放排他锁，留下可复用的句柄与常驻索引。
    fn release_lock(&mut self) {
        self.lock = None;
    }

    /// 复用句柄追加一批：短暂取锁、核对磁盘、写帧、释放锁。
    ///
    /// 核对只用一次 `metadata` 与内存里的尾号：
    /// - 文件长度与内存记录一致且序号相接时，说明没有别的进程插写，直接落盘；
    /// - 任一不符时重新与磁盘对齐（修复撕裂尾、重建索引、重算尾号），再按对齐结果
    ///   决定接受还是返回 [`EventLogError::SequenceTailMismatch`]。
    pub fn append_batch_reusing(
        &mut self,
        expected_next: u64,
        generation: u64,
        events: &[RuntimeEventRecord],
    ) -> Result<u64, EventLogError> {
        // 代际不符说明日志已被整体重写：旧句柄指向的文件已经不是当前日志。
        if self.generation != generation {
            return Err(EventLogError::StaleHandle);
        }
        if self.lock.is_none() {
            let started = std::time::Instant::now();
            self.lock = Some(ExclusiveLock::acquire(&self.path.with_extension("lock"))?);
            let lock_wait_ms = started.elapsed().as_millis();
            if lock_wait_ms >= SLOW_APPEND_MS {
                yino_logger::warning(&format!(
                    "事件日志抢锁偏慢：log={} 等锁={}ms",
                    self.path.display(),
                    lock_wait_ms
                ));
            }
        }
        self.deferred_sync = false;
        self.segments = AppendSegments::default();
        let lock_started = std::time::Instant::now();
        let outcome = self.append_locked(expected_next, events);
        let hold_ms = lock_started.elapsed().as_millis();
        // 排他锁只覆盖「校验 + 写帧 + 索引」：先释放锁，再在锁外等待落盘屏障，
        // 避免一次秒级 fsync 把同日志的其它写者堵在抢锁上。
        self.release_lock();
        let sync_started = std::time::Instant::now();
        let outcome = match outcome {
            Ok(end) => self.finish_deferred_sync().map(|()| end),
            Err(error) => Err(error),
        };
        let sync_ms = sync_started.elapsed().as_millis();
        match classify_slow_append(hold_ms, sync_ms) {
            SlowAppend::Hold => {
                // 等锁已单独留痕；这里给出持锁耗时、锁外落盘耗时与帧数，便于把慢追加归因到段。
                yino_logger::warning(&format!(
                    "事件日志追加持锁偏慢：log={} 持锁耗时={}ms 落盘耗时={}ms 帧数={} 分段：{}",
                    self.path.display(),
                    hold_ms,
                    sync_ms,
                    events.len(),
                    self.segments.summary()
                ));
            }
            SlowAppend::Sync => {
                // 锁外纯 fsync 延迟不是锁竞争：降到 INFO 单独标注，避免污染持锁告警口径。
                yino_logger::info(&format!(
                    "事件日志追加落盘偏慢：log={} 持锁耗时={}ms 落盘耗时={}ms 帧数={} 分段：{}",
                    self.path.display(),
                    hold_ms,
                    sync_ms,
                    events.len(),
                    self.segments.summary()
                ));
            }
            SlowAppend::None => {}
        }
        outcome
    }

    /// 持锁状态下的追加主体；错误路径由调用方统一释放锁。
    fn append_locked(
        &mut self,
        expected_next: u64,
        events: &[RuntimeEventRecord],
    ) -> Result<u64, EventLogError> {
        let stat_started = std::time::Instant::now();
        let metadata = std::fs::metadata(&self.path).ok();
        let actual_len = metadata.as_ref().map(|meta| meta.len()).unwrap_or(0);
        let actual_modified = metadata.as_ref().and_then(|meta| meta.modified().ok());
        self.segments.stat_us += stat_started.elapsed().as_micros();
        // 三项判据缺一不可：长度发现追加、修改时刻发现等长替换、尾号发现控制面与文件不同步。
        let length_changed = actual_len != self.bytes_len;
        let modification_changed = match (self.modified, actual_modified) {
            (Some(known), Some(actual)) => known != actual,
            _ => false,
        };
        if length_changed || modification_changed || self.next_sequence != expected_next {
            let align_started = std::time::Instant::now();
            self.resync(expected_next)?;
            self.segments.align_us += align_started.elapsed().as_micros();
        }
        self.next_sequence = expected_next;
        let outcome = self.append_batch_with_sync(events, SyncTiming::Deferred);
        if outcome.is_ok() {
            let modified_started = std::time::Instant::now();
            let meta = self.file.as_ref().and_then(|file| file.metadata().ok());
            self.modified = meta.and_then(|meta| meta.modified().ok());
            self.segments.stat_us += modified_started.elapsed().as_micros();
        }
        outcome
    }

    /// 重新与磁盘对齐：修复撕裂尾、重建索引、重算尾号。
    fn resync(&mut self, expected_next: u64) -> Result<(), EventLogError> {
        // 重新对齐要重新打开文件与索引句柄：旧句柄的写入位置与索引字节数都已失效。
        self.file = None;
        self.index_file = None;
        self.index_disabled = false;
        let len = std::fs::metadata(&self.path)
            .map(|meta| meta.len())
            .unwrap_or(0);
        let repaired = repair_torn_tail(&self.path, len)?;
        ensure_index(&self.path, repaired)?;
        self.index_state = index::load(&self.path, repaired);
        /*
         * 索引只覆盖「已落盘的数据帧」：覆盖长度必须正好等于修复后的文件长度。
         * `index::load` 已经这样校验，这里再核一次是防御性自检，避免将来放宽校验后
         * 常驻索引带着过期偏移继续被写路径使用。
         */
        if self
            .index_state
            .as_ref()
            .is_some_and(|state| state.covered_len() != repaired)
        {
            self.index_state = None;
        }
        self.index_bytes = std::fs::metadata(index::index_path(&self.path))
            .map(|meta| meta.len())
            .unwrap_or(0);
        if repaired == 0 {
            // 空日志：0 与 1 都是合规起点，与 `open_at` 同一口径。
            if expected_next > 1 {
                return Err(EventLogError::SequenceTailMismatch {
                    expected: expected_next,
                    actual: 0,
                });
            }
            self.header_written = false;
            self.bytes_len = 0;
            self.next_sequence = expected_next;
            self.modified = std::fs::metadata(&self.path)
                .ok()
                .and_then(|metadata| metadata.modified().ok());
            return Ok(());
        }
        let (header, durable_next) = restore_metadata(&self.path, repaired)?;
        self.header = header;
        self.header_written = true;
        self.bytes_len = repaired;
        // 拒绝路径也先落真实尾号：否则下次追加会因尾号不等反复对齐，并发冲突下形成活锁。
        self.next_sequence = durable_next;
        self.modified = std::fs::metadata(&self.path)
            .ok()
            .and_then(|metadata| metadata.modified().ok());
        if durable_next != expected_next {
            return Err(EventLogError::SequenceTailMismatch {
                expected: expected_next,
                actual: durable_next.saturating_sub(1),
            });
        }
        Ok(())
    }
}

/// 慢追加归因档位：持锁超过阈值优先按 WARN；只有锁外落盘慢时单独归到落盘偏慢。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SlowAppend {
    None,
    Hold,
    Sync,
}

fn classify_slow_append(hold_ms: u128, sync_ms: u128) -> SlowAppend {
    if hold_ms >= SLOW_APPEND_MS {
        SlowAppend::Hold
    } else if sync_ms >= SLOW_SYNC_MS {
        SlowAppend::Sync
    } else {
        SlowAppend::None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slow_append_thresholds_separate_lock_hold_from_sync() {
        assert_eq!(classify_slow_append(99, 299), SlowAppend::None);
        assert_eq!(classify_slow_append(100, 0), SlowAppend::Hold);
        assert_eq!(classify_slow_append(1, 300), SlowAppend::Sync);
        assert_eq!(classify_slow_append(100, 866), SlowAppend::Hold);
        assert_eq!(classify_slow_append(99, 300), SlowAppend::Sync);
    }
}

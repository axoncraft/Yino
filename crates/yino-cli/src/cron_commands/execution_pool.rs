//! Cron 执行侧工作线程池。
//!
//! tick 线程只负责领取与派发：任务体时长不可控（脚本、清理、Agent turn），一旦在
//! tick 线程里同步执行，一个永挂的任务就会拖死整个调度循环，所有后续任务都不再触发。
//! 执行在这里异步推进，tick 立刻返回本轮结算摘要。

use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex,
        mpsc::{self, Receiver, Sender},
    },
    thread,
    time::Instant,
};

use super::{
    execution::CronExecutionAdapter,
    repository::{CronClaim, CronRepository},
    tick::{CronRunAttempt, execute_and_persist},
};
use crate::constants::DAEMON_TURN_WAIT_LIMIT;

/// 执行侧并发槽位。
///
/// 至少两个：一个长任务阻塞时，其余到期任务仍要能推进。上限不宜过大：
/// 每个槽位都持有一条独立的 Cron SQLite 连接与心跳线程。
pub(super) const CRON_EXECUTION_WORKERS: usize = 4;

/// 工作槽位滞留告警宽限：合法等待/墙钟预算耗尽后，再留两分钟给移交、收口与落账。
const STALL_WARN_GRACE_MS: u64 = 2 * 60 * 1_000;
/// Agent 工作槽位滞留告警阈值：前台等待上限加宽限。
/// 注意：这不是 Agent 回合总耗时上限；到期后 `execute_and_persist` 会转为 `Deferred` 释放槽位，
/// 后续长任务总时长由 `inflight.rs` 独立跟踪。
const AGENT_RUNNING_STALL_WARN_MS: u64 =
    DAEMON_TURN_WAIT_LIMIT.as_secs() * 1_000 + STALL_WARN_GRACE_MS;
/// 无 Agent 脚本任务工作槽位滞留告警阈值：脚本 30 分钟墙钟上限加宽限。
const NO_AGENT_RUNNING_STALL_WARN_MS: u64 =
    super::script::DEFAULT_TIMEOUT.as_secs() * 1_000 + STALL_WARN_GRACE_MS;

/// 按任务类型返回在途告警阈值（毫秒）。
const fn running_stall_warn_ms(no_agent: bool) -> u64 {
    if no_agent {
        NO_AGENT_RUNNING_STALL_WARN_MS
    } else {
        AGENT_RUNNING_STALL_WARN_MS
    }
}

struct CronDispatchTask {
    claim: CronClaim,
    scheduled: bool,
}

#[derive(Default)]
struct PoolState {
    /// 已派发、尚未收口的任务数。
    inflight: usize,
    /// 在途任务开始时刻与对应任务类型的告警阈值（毫秒）。
    started_at: HashMap<String, (Instant, u64)>,
    /// 已经上报过巡检警告的任务，保证每例只警一次。
    stalled_reported: HashSet<String>,
}

/// Cron 执行侧：固定大小工作线程 + 有界在途槽位。
pub(crate) struct CronExecutionPool {
    sender: Sender<CronDispatchTask>,
    state: Arc<Mutex<PoolState>>,
    capacity: usize,
}

impl CronExecutionPool {
    /// 按生产并发度启动执行线程。
    pub(crate) fn start(adapter: Arc<dyn CronExecutionAdapter>) -> Self {
        Self::with_workers(adapter, CRON_EXECUTION_WORKERS)
    }

    fn with_workers(adapter: Arc<dyn CronExecutionAdapter>, workers: usize) -> Self {
        let target = workers.max(1);
        let (sender, receiver) = mpsc::channel();
        let receiver = Arc::new(Mutex::new(receiver));
        let state = Arc::new(Mutex::new(PoolState::default()));
        let mut capacity = 0;
        for index in 0..target {
            let receiver = Arc::clone(&receiver);
            let state = Arc::clone(&state);
            let adapter = Arc::clone(&adapter);
            let spawned = thread::Builder::new()
                .name(format!("yino-cron-exec-{index}"))
                .spawn(move || run_cron_execution_worker(adapter, receiver, state))
                .is_ok();
            if spawned {
                capacity += 1;
            }
        }
        if capacity == 0 {
            // 没有执行线程时宁可停领，也不能领了不跑：排队任务没有心跳，会被租约过期重领。
            yino_logger::error("Cron 执行线程全部启动失败：本轮任务不会被领取");
        }
        Self {
            sender,
            state,
            capacity,
        }
    }

    /// 是否还有空闲槽位；`reserved` 是本轮已领取、尚未投递的数量。
    ///
    /// 领取阶段发生在投递之前：只看 `inflight` 会让同一轮把一个以上任务领进队列，
    /// 队列里的任务没有心跳，租约过期后会被重复执行。
    pub(crate) fn has_capacity_with(&self, reserved: usize) -> bool {
        self.lock().inflight.saturating_add(reserved) < self.capacity
    }

    /// 投递一次已认领的执行。投递失败时不保留在途计数。
    pub(crate) fn dispatch(&self, claim: CronClaim, scheduled: bool) -> Result<(), String> {
        let job_id = claim.job.job_id.clone();
        let stall_warn_ms = running_stall_warn_ms(claim.job.no_agent);
        {
            let mut state = self.lock();
            state.inflight = state.inflight.saturating_add(1);
            state
                .started_at
                .insert(job_id.clone(), (Instant::now(), stall_warn_ms));
        }
        self.sender
            .send(CronDispatchTask { claim, scheduled })
            .map_err(|_| {
                let mut state = self.lock();
                state.inflight = state.inflight.saturating_sub(1);
                state.started_at.remove(&job_id);
                "Cron 执行线程已退出，拒绝派发".to_owned()
            })
    }

    /// 当前在途任务数。
    pub(crate) fn running(&self) -> usize {
        self.lock().inflight
    }

    /// 在途任务巡检：超过对应任务类型阈值仍未收口的任务每例只上报一次。
    pub(crate) fn stalled_runs(&self) -> Vec<(String, u64, u64)> {
        let mut state = self.lock();
        let now = Instant::now();
        let mut stalled = Vec::new();
        let mut reported = Vec::new();
        for (job_id, (started_at, stall_warn_ms)) in &state.started_at {
            let elapsed = now.saturating_duration_since(*started_at);
            if elapsed.as_millis() >= u128::from(*stall_warn_ms)
                && !state.stalled_reported.contains(job_id)
            {
                stalled.push((job_id.clone(), elapsed.as_secs(), stall_warn_ms / 1_000));
                reported.push(job_id.clone());
            }
        }
        for job_id in reported {
            state.stalled_reported.insert(job_id);
        }
        stalled
    }

    /// 允许测试直接指定并发度，生产入口一律走 [`Self::start`]。
    #[cfg(test)]
    pub(super) fn start_with_workers(
        adapter: Arc<dyn CronExecutionAdapter>,
        workers: usize,
    ) -> Self {
        Self::with_workers(adapter, workers)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, PoolState> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

fn run_cron_execution_worker(
    adapter: Arc<dyn CronExecutionAdapter>,
    receiver: Arc<Mutex<Receiver<CronDispatchTask>>>,
    state: Arc<Mutex<PoolState>>,
) {
    loop {
        let task = {
            let guard = receiver
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.recv()
        };
        let Ok(task) = task else {
            return;
        };
        let result = execute_claim(adapter.as_ref(), &task.claim, task.scheduled);
        {
            let mut state = state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            state.inflight = state.inflight.saturating_sub(1);
            state.started_at.remove(&task.claim.job.job_id);
            state.stalled_reported.remove(&task.claim.job.job_id);
        }
        if let Err(error) = result {
            yino_logger::warning(&format!(
                "Cron 任务执行未落终态：job={} 错误={error}",
                task.claim.job.job_id
            ));
        }
    }
}

/// 执行线程自己开仓库连接：SQLite 连接不跨线程共享，心跳与结算都落在本线程生命周期上。
fn execute_claim(
    adapter: &dyn CronExecutionAdapter,
    claim: &CronClaim,
    scheduled: bool,
) -> Result<CronRunAttempt, String> {
    let repository = CronRepository::open(adapter.yino_root())?;
    execute_and_persist(adapter, &repository, claim, scheduled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stall_thresholds_follow_task_type_budget() {
        assert_eq!(running_stall_warn_ms(false), 600_000 + STALL_WARN_GRACE_MS);
        assert_eq!(running_stall_warn_ms(true), 1_800_000 + STALL_WARN_GRACE_MS);
        assert_eq!(running_stall_warn_ms(false), 720_000);
        assert_eq!(running_stall_warn_ms(true), 1_920_000);
    }
}

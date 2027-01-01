//! 进程内常驻 post-run governance 消费器：避免 Daemon 场景每轮派生短命 OS 子进程冷启 `MemoryHub`。

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

const GOVERNANCE_IDLE_POLL_MS: u64 = 5_000;
const GOVERNANCE_MIN_RETRY_WAIT_MS: u64 = 50;
const GOVERNANCE_RESIDENT_WORKERS: usize = 2;
const GOVERNANCE_PENDING_WAKE_CAP: usize = GOVERNANCE_RESIDENT_WORKERS * 4;

struct ResidentGovernanceSignal {
    wake: (Mutex<usize>, Condvar),
}

static RESIDENT_SIGNAL: OnceLock<Arc<ResidentGovernanceSignal>> = OnceLock::new();

/// 在 Daemon 宿主启动时注册进程内常驻治理消费线程（双路并行，避免单轮慢反思阻塞多会话人格结算）。
pub(crate) fn start_resident_governance_worker(config_path: PathBuf, running: Arc<AtomicBool>) {
    let signal = RESIDENT_SIGNAL.get_or_init(|| {
        Arc::new(ResidentGovernanceSignal {
            wake: (Mutex::new(0), Condvar::new()),
        })
    });
    for index in 0..GOVERNANCE_RESIDENT_WORKERS {
        let worker_signal = Arc::clone(signal);
        let worker_config = config_path.clone();
        let worker_running = Arc::clone(&running);
        let _ = thread::Builder::new()
            .name(format!("yino-daemon-governance-{index}"))
            .spawn(move || {
                let mut wait_ms = GOVERNANCE_IDLE_POLL_MS;
                while worker_running.load(Ordering::Acquire) {
                    let (lock, cvar) = &worker_signal.wake;
                    if let Ok(mut pending) = lock.lock() {
                        if *pending == 0 {
                            pending =
                                match cvar.wait_timeout(pending, Duration::from_millis(wait_ms)) {
                                    Ok((g, _)) => g,
                                    Err(p) => p.into_inner().0,
                                };
                        }
                        if *pending > 0 {
                            *pending -= 1;
                        }
                    }
                    wait_ms = GOVERNANCE_IDLE_POLL_MS;
                    if !worker_running.load(Ordering::Acquire) {
                        break;
                    }
                    loop {
                        if !worker_running.load(Ordering::Acquire) {
                            break;
                        }
                        match crate::run_commands::run_governance_worker_nonblocking(&worker_config)
                        {
                            Ok(tick) if tick.completed > 0 => {
                                if let Ok(pending) = worker_signal.wake.0.lock()
                                    && *pending > 0
                                {
                                    worker_signal.wake.1.notify_one();
                                }
                                continue;
                            }
                            Ok(tick) => {
                                if let Some(delay) = tick.next_retry_delay_ms {
                                    wait_ms = delay.clamp(
                                        GOVERNANCE_MIN_RETRY_WAIT_MS,
                                        GOVERNANCE_IDLE_POLL_MS,
                                    );
                                }
                                break;
                            }
                            Err(err) => {
                                yino_logger::debug(&format!(
                                    "daemon governance worker error: {err}"
                                ));
                                break;
                            }
                        }
                    }
                }
            });
    }
}

/// 若当前进程运行在 Daemon 宿主内且已注册常驻治理线程，则递增唤醒计数并唤醒单个线程返回 `true`。
#[must_use]
pub(crate) fn notify_resident_governance_worker() -> bool {
    let Some(signal) = RESIDENT_SIGNAL.get() else {
        return false;
    };
    let (lock, cvar) = &signal.wake;
    if let Ok(mut pending) = lock.lock() {
        *pending = pending.saturating_add(1).min(GOVERNANCE_PENDING_WAKE_CAP);
        cvar.notify_one();
        return true;
    }
    false
}

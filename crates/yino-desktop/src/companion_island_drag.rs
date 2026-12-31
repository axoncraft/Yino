//! 悬浮球的原生无锁跨屏拖拽与落点持久化调度。
//!
//! 关键约束：
//! - `WindowEvent::Moved` 热路径全程零 `Mutex` 锁，仅更新原子时间戳；
//! - 屏内任意位置松手绝不二次调用 `set_position`，彻底消除回弹与假滑行；
//! - 仅当窗口被拖出工作区边界时才单次钳制回屏内。

use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use tauri::{Emitter, Manager, PhysicalPosition, WebviewWindow};

use yino_client_core::island_prefs::DrawerSize;

use crate::companion_floating_platform::{
    default_assistant_position, position_from_collapsed_outer, position_from_outer,
};
use crate::companion_island::{
    ISLAND_PREFS_EVENT, current_surface_mode, monitor_geometry, monitor_id_of, position_window,
    remember_actual_frame,
};
use crate::companion_island_platform::{IslandSurfaceMode, WINDOW_SHADOW_PAD};

/// 仅作为前端 `mouseup` 丢失时的兜底收尾静默窗（毫秒），避免拖中短暂停顿被误判松手。
const DRAG_SETTLE_DELAY_MS: u64 = 450;
/// 零位移拖拽后自动复位拖拽标记的保护超时（毫秒）。
const DRAG_IDLE_ABORT_MS: u64 = 1_600;
/// 拖拽静默监测轮询步长（毫秒）。
const DRAG_POLL_STEP_MS: u64 = 60;
/// 程序化改位置/尺寸期间忽略 `Moved` 事件的保护窗（毫秒）。
const PROGRAMMATIC_MOVE_GUARD_MS: u64 = 320;

static EPOCH: OnceLock<Instant> = OnceLock::new();
/// 用户是否正在原生拖拽悬浮球窗口。
static DRAGGING: AtomicBool = AtomicBool::new(false);
/// 本次拖拽是否收到过至少一次真实位移事件。
static DRAG_MOVED: AtomicBool = AtomicBool::new(false);
/// 单实例拖拽静默守护任务是否正在运行。
static DRAG_SETTLE_RUNNING: AtomicBool = AtomicBool::new(false);
/// 最近一次真实拖拽位移时刻（相对 `EPOCH` 的毫秒数）。
static LAST_MOVE_MS: AtomicU64 = AtomicU64::new(0);
/// 用户是否正在原生缩放悬浮球抽屉窗口。
static RESIZING: AtomicBool = AtomicBool::new(false);
/// 本次缩放是否收到过至少一次真实尺寸变化事件。
static RESIZE_CHANGED: AtomicBool = AtomicBool::new(false);
/// 单实例缩放静默守护任务是否正在运行。
static RESIZE_SETTLE_RUNNING: AtomicBool = AtomicBool::new(false);
/// 最近一次真实缩放变化时刻（相对 `EPOCH` 的毫秒数）。
static LAST_RESIZE_MS: AtomicU64 = AtomicU64::new(0);
/// 程序化移动屏蔽截止时刻（相对 `EPOCH` 的毫秒数）。
static PROGRAMMATIC_UNTIL_MS: AtomicU64 = AtomicU64::new(0);

fn now_ms() -> u64 {
    let origin = EPOCH.get_or_init(Instant::now);
    u64::try_from(origin.elapsed().as_millis()).unwrap_or(u64::MAX)
}

pub(crate) fn is_dragging() -> bool {
    DRAGGING.load(Ordering::Acquire)
}

pub(crate) fn is_resizing() -> bool {
    RESIZING.load(Ordering::Acquire)
}

pub(crate) fn is_interacting() -> bool {
    is_dragging() || is_resizing()
}

pub(crate) fn reset_drag_flags() {
    DRAGGING.store(false, Ordering::Release);
    DRAG_MOVED.store(false, Ordering::Release);
    RESIZING.store(false, Ordering::Release);
    RESIZE_CHANGED.store(false, Ordering::Release);
}

pub(crate) fn mark_resize_begin() {
    PROGRAMMATIC_UNTIL_MS.store(0, Ordering::Release);
    RESIZE_CHANGED.store(false, Ordering::Release);
    LAST_RESIZE_MS.store(now_ms(), Ordering::Release);
    RESIZING.store(true, Ordering::Release);
}

pub(crate) fn cancel_resize_state() {
    RESIZING.store(false, Ordering::Release);
}

pub(crate) fn record_window_resized() {
    if !RESIZING.load(Ordering::Acquire) {
        return;
    }
    let current = now_ms();
    if current < PROGRAMMATIC_UNTIL_MS.load(Ordering::Acquire) {
        return;
    }
    RESIZE_CHANGED.store(true, Ordering::Release);
    LAST_RESIZE_MS.store(current, Ordering::Release);
}

pub(crate) fn mark_drag_begin() {
    PROGRAMMATIC_UNTIL_MS.store(0, Ordering::Release);
    DRAG_MOVED.store(false, Ordering::Release);
    LAST_MOVE_MS.store(now_ms(), Ordering::Release);
    DRAGGING.store(true, Ordering::Release);
}

pub(crate) fn cancel_drag_state() {
    DRAGGING.store(false, Ordering::Release);
}

pub(crate) fn record_window_moved() {
    if !DRAGGING.load(Ordering::Acquire) {
        return;
    }
    let current = now_ms();
    if current < PROGRAMMATIC_UNTIL_MS.load(Ordering::Acquire) {
        return;
    }
    DRAG_MOVED.store(true, Ordering::Release);
    LAST_MOVE_MS.store(current, Ordering::Release);
}

pub(crate) fn mark_programmatic_move() {
    PROGRAMMATIC_UNTIL_MS.store(
        now_ms().saturating_add(PROGRAMMATIC_MOVE_GUARD_MS),
        Ordering::Release,
    );
}

/// 启动唯一一个拖拽收尾兜底协程：仅在 `mouseup` 未及时到达时收敛落点。
pub(crate) fn spawn_drag_settle_watcher(window: WebviewWindow) {
    if DRAG_SETTLE_RUNNING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    tauri::async_runtime::spawn(async move {
        struct RunningGuard;
        impl Drop for RunningGuard {
            fn drop(&mut self) {
                DRAG_SETTLE_RUNNING.store(false, Ordering::Release);
            }
        }
        let _guard = RunningGuard;
        loop {
            tokio::time::sleep(Duration::from_millis(DRAG_POLL_STEP_MS)).await;
            if !DRAGGING.load(Ordering::Acquire) {
                break;
            }
            let quiet = now_ms().saturating_sub(LAST_MOVE_MS.load(Ordering::Acquire));
            if DRAG_MOVED.load(Ordering::Acquire) {
                if quiet >= DRAG_SETTLE_DELAY_MS {
                    if DRAGGING.swap(false, Ordering::AcqRel) {
                        commit_drag_position(&window);
                    }
                    break;
                }
            } else if quiet >= DRAG_IDLE_ABORT_MS {
                DRAGGING.store(false, Ordering::Release);
                break;
            }
        }
    });
}

/// 持久化当前真实落点；仅在窗口超出工作区边界时做一次钳制，屏内零回弹。
pub(crate) fn commit_drag_position(window: &WebviewWindow) {
    let Ok(outer) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    let monitor = monitor_geometry(window);
    let monitor_id = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| monitor_id_of(&m));

    let logical_x = (f64::from(outer.x) - monitor.phys_origin_x) / monitor.scale;
    let logical_y = (f64::from(outer.y) - monitor.phys_origin_y) / monitor.scale;
    let logical_w = f64::from(size.width) / monitor.scale;
    let logical_h = f64::from(size.height) / monitor.scale;

    let work_area = monitor.logical_work_area();
    let (pos, needs_clamp) = match current_surface_mode() {
        IslandSurfaceMode::Collapsed { edge_peek, spec } => {
            let current_pos = crate::connection::runtime()
                .island_preferences()
                .assistant_position
                .unwrap_or_else(default_assistant_position);
            position_from_collapsed_outer(
                logical_x,
                logical_y,
                work_area,
                edge_peek,
                current_pos,
                spec,
            )
        }
        _ => position_from_outer(logical_x, logical_y, logical_w, logical_h, work_area),
    };

    let runtime = crate::connection::runtime();
    let mut prefs = runtime.island_preferences();
    if let Some(id) = monitor_id {
        prefs.monitor_id = Some(id);
    }
    prefs.assistant_position = Some(pos);
    let saved = runtime
        .set_island_preferences(prefs.clone())
        .unwrap_or(prefs);

    if needs_clamp {
        position_window(window, &saved, current_surface_mode(), true);
    } else {
        remember_actual_frame(PhysicalPosition::new(outer.x, outer.y), size);
    }
    let _ = window.app_handle().emit(ISLAND_PREFS_EVENT, &saved);
}

/// 前端松手时 0ms 主动持久化落点。
pub(crate) fn finish_drag_now(window: &WebviewWindow) {
    if DRAGGING.swap(false, Ordering::AcqRel) {
        commit_drag_position(window);
    }
}

/// 启动唯一一个缩放收尾兜底协程：仅在 `mouseup` 未及时到达时收敛落盘。
pub(crate) fn spawn_resize_settle_watcher(window: WebviewWindow) {
    if RESIZE_SETTLE_RUNNING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    tauri::async_runtime::spawn(async move {
        struct RunningGuard;
        impl Drop for RunningGuard {
            fn drop(&mut self) {
                RESIZE_SETTLE_RUNNING.store(false, Ordering::Release);
            }
        }
        let _guard = RunningGuard;
        loop {
            tokio::time::sleep(Duration::from_millis(DRAG_POLL_STEP_MS)).await;
            if !RESIZING.load(Ordering::Acquire) {
                break;
            }
            let quiet = now_ms().saturating_sub(LAST_RESIZE_MS.load(Ordering::Acquire));
            if RESIZE_CHANGED.load(Ordering::Acquire) {
                if quiet >= DRAG_SETTLE_DELAY_MS {
                    if RESIZING.swap(false, Ordering::AcqRel) {
                        commit_resize_bounds(&window);
                    }
                    break;
                }
            } else if quiet >= DRAG_IDLE_ABORT_MS {
                RESIZING.store(false, Ordering::Release);
                break;
            }
        }
    });
}

/// 持久化原生缩放后的抽屉逻辑内容尺寸与锚点位置。
pub(crate) fn commit_resize_bounds(window: &WebviewWindow) {
    let Ok(outer) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    let monitor = monitor_geometry(window);
    let logical_x = (f64::from(outer.x) - monitor.phys_origin_x) / monitor.scale;
    let logical_y = (f64::from(outer.y) - monitor.phys_origin_y) / monitor.scale;
    let logical_w = f64::from(size.width) / monitor.scale;
    let logical_h = f64::from(size.height) / monitor.scale;
    let content_w = (logical_w - WINDOW_SHADOW_PAD * 2.0).round().max(1.0) as u16;
    let content_h = (logical_h - WINDOW_SHADOW_PAD * 2.0).round().max(1.0) as u16;
    let drawer_size = DrawerSize {
        width: content_w,
        height: content_h,
    }
    .clamped();
    let (pos, needs_clamp) = position_from_outer(
        logical_x,
        logical_y,
        logical_w,
        logical_h,
        monitor.logical_work_area(),
    );

    let runtime = crate::connection::runtime();
    let mut prefs = runtime.island_preferences();
    prefs.drawer_size = Some(drawer_size);
    prefs.assistant_position = Some(pos);
    let saved = runtime
        .set_island_preferences(prefs.clone())
        .unwrap_or(prefs);
    if needs_clamp {
        position_window(window, &saved, current_surface_mode(), true);
    } else {
        remember_actual_frame(PhysicalPosition::new(outer.x, outer.y), size);
    }
    let _ = window.app_handle().emit(ISLAND_PREFS_EVENT, &saved);
}

/// 前端松手时 0ms 主动持久化缩放尺寸。
pub(crate) fn finish_resize_now(window: &WebviewWindow) {
    if RESIZING.swap(false, Ordering::AcqRel) {
        commit_resize_bounds(window);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Mutex, MutexGuard};

    use super::*;

    /// 拖拽与缩放状态是进程级原子量：默认并行测试会互相重置，用同一把锁串行化。
    static DRAG_TEST_LOCK: Mutex<()> = Mutex::new(());

    fn lock_drag_tests() -> MutexGuard<'static, ()> {
        DRAG_TEST_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    #[test]
    fn programmatic_move_is_ignored_while_user_drag_records() {
        let _guard = lock_drag_tests();
        reset_drag_flags();
        mark_drag_begin();
        assert!(is_dragging());
        mark_programmatic_move();
        record_window_moved();
        assert!(!DRAG_MOVED.load(Ordering::Acquire));

        PROGRAMMATIC_UNTIL_MS.store(0, Ordering::Release);
        record_window_moved();
        assert!(DRAG_MOVED.load(Ordering::Acquire));
        reset_drag_flags();
        assert!(!is_dragging());
    }

    #[test]
    fn programmatic_guard_ignores_resize_while_user_resize_records() {
        let _guard = lock_drag_tests();
        reset_drag_flags();
        mark_resize_begin();
        assert!(is_resizing());
        assert!(is_interacting());
        mark_programmatic_move();
        record_window_resized();
        assert!(!RESIZE_CHANGED.load(Ordering::Acquire));

        PROGRAMMATIC_UNTIL_MS.store(0, Ordering::Release);
        record_window_resized();
        assert!(RESIZE_CHANGED.load(Ordering::Acquire));
        reset_drag_flags();
        assert!(!is_interacting());
    }
}

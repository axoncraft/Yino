//! 独立系统级悬浮球浮窗（`companion-island`）的宿主管控。
//!
//! 职责单一：
//! - 按 `IslandPreferences` 与平台能力按需创建、首帧就绪后静默显现（带 450ms 兜底）、显隐与重定位；
//! - 维护收起态（头像悬浮球）、消息横幅态、展开抽屉态三态几何；
//! - 绑定原生 OS 右键菜单与无锁跨屏拖拽落点持久化；
//! - 持久化待消费的冷启唤醒通话、语音通话活跃归属（防主窗收进托盘误挂断）、唤醒监听状态与人格刷新通知。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, PhysicalSize, Theme,
    WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use yino_client_core::island_prefs::IslandPreferences;

use crate::companion_floating_platform::{compute_assistant_frame, default_assistant_position};
pub(crate) use crate::companion_island_drag::{
    cancel_drag_state, cancel_resize_state, finish_drag_now, finish_resize_now, is_interacting,
    mark_drag_begin, mark_resize_begin, record_window_moved, record_window_resized,
    spawn_drag_settle_watcher, spawn_resize_settle_watcher,
};
pub(crate) use crate::companion_island_ipc::dispatch_dev_command;
pub use crate::companion_island_ipc::{
    island_begin_drag, island_begin_resize, island_end_drag, island_end_resize, island_get_state,
    island_get_wake_status, island_notify_ready, island_notify_session_changed, island_open_main,
    island_play_audio_fallback, island_set_surface, island_set_voice_active, island_sync_state,
    island_sync_wake_status, island_test_notification, island_trigger_wake_call,
};
pub use crate::companion_island_menu::island_show_context_menu;
use crate::companion_island_platform::{
    CollapsedFrameSpec, EDGE_MARGIN, EXPANDED_MAX_HEIGHT, EXPANDED_MAX_WIDTH, EXPANDED_MIN_HEIGHT,
    EXPANDED_MIN_WIDTH, IslandCapability, IslandSurfaceMode, IslandWindowFrame, WINDOW_SHADOW_PAD,
    WorkAreaRect, detect_capability,
};

/// 主工作台窗口标签。
pub(crate) const MAIN_WINDOW_LABEL: &str = "main";
/// 独立悬浮球窗口标签。
pub const ISLAND_WINDOW_LABEL: &str = "companion-island";
/// 双窗口主题同步事件。
pub const THEME_CHANGED_EVENT: &str = "yino://theme-changed";
/// 双窗口使用模式同步事件。
pub const PRESENTATION_MODE_CHANGED_EVENT: &str = "yino://presentation-mode-changed";
/// 双窗口悬浮球偏好同步事件。
pub const ISLAND_PREFS_EVENT: &str = "yino://island-preferences-changed";
/// 唤醒词或快捷入口直通悬浮球通话事件（定向发给悬浮球）。
pub const ISLAND_WAKE_CALL_EVENT: &str = "yino://island-wake-call";
/// 主窗口向悬浮球同步运行态摘要（定向发给悬浮球）。
pub const ISLAND_STATE_EVENT: &str = "yino://island-state";
/// 悬浮球向主窗口派发跳转动作（定向发给主窗口）。
pub const ISLAND_MAIN_ACTION_EVENT: &str = "yino://island-main-action";
/// 悬浮球向主窗口静默通报会话创建/提交/问答已变更，不抢焦点。
pub const ISLAND_SESSION_CHANGED_EVENT: &str = "yino://island-session-changed";
/// 悬浮球向主窗口同步实时语音唤醒监听状态（定向发给主窗口）。
pub const ISLAND_WAKE_STATUS_EVENT: &str = "yino://island-wake-status";
/// 悬浮球接管系统通知的实时消息事件（定向发给悬浮球）。
pub const ISLAND_NOTIFICATION_EVENT: &str = "yino://island-notification";
/// 悬浮球冷启动未解锁 Web Audio 时的主窗提示音兜底事件（定向发给主窗口）。
pub const ISLAND_AUDIO_FALLBACK_EVENT: &str = "yino://island-audio-fallback";

/// 投递到悬浮球的系统消息载荷。
#[derive(Debug, Clone)]
pub struct IslandNotificationInput {
    /// 消息类别：`turn` / `question` / `update` / `test`。
    pub kind: String,
    /// 语义色调：`ok` / `warning` / `danger` / `info`。
    pub tone: String,
    /// 主标题（如会话标题或版本提醒标题）。
    pub title: String,
    /// 摘要正文。
    pub body: String,
    /// 关联会话标识（点击卡片直达主窗对应会话）。
    pub session_id: Option<String>,
    /// 非会话类动作（如 `open_settings`）。
    pub action: Option<String>,
    /// 目标设置分区（如 `about`）。
    pub settings_section: Option<String>,
    /// 为真时静默呈现微动画不重复播音（用于设置页试听已播音的场景）。
    pub silent: bool,
}

/// 首帧就绪兜底超时（毫秒）：前端异常时仍能按时显现。
const READY_REVEAL_TIMEOUT_MS: u64 = 450;

static APP: OnceLock<AppHandle> = OnceLock::new();
static CAPABILITY: OnceLock<IslandCapability> = OnceLock::new();
static SURFACE_MODE: OnceLock<Mutex<IslandSurfaceMode>> = OnceLock::new();
static LAST_FRAME: OnceLock<Mutex<Option<IslandWindowFrame>>> = OnceLock::new();
static ISLAND_READY: AtomicBool = AtomicBool::new(false);
static ISLAND_VOICE_ACTIVE: AtomicBool = AtomicBool::new(false);

/// 获取当前平台的独立悬浮球支持结论。
#[must_use]
pub fn capability() -> IslandCapability {
    CAPABILITY.get_or_init(detect_capability).clone()
}

/// 悬浮球当前是否处于活跃免提语音通话中。
#[must_use]
pub fn is_voice_active() -> bool {
    ISLAND_VOICE_ACTIVE.load(Ordering::SeqCst)
}

/// 判定当前是否处于临时勿扰窗口内。
#[must_use]
pub fn is_dnd_active(prefs: &IslandPreferences) -> bool {
    let Some(until_ms) = prefs.dnd_until_ms else {
        return false;
    };
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0);
    now_ms < until_ms
}

/// 生成稳定的显示器标识（名称 + 物理原点）。
pub(crate) fn monitor_id_of(monitor: &Monitor) -> String {
    let name = monitor.name().map_or("monitor", String::as_str);
    let pos = monitor.position();
    format!("{name}@{}x{}", pos.x, pos.y)
}

/// 计算悬浮球在指定形态下的窗口逻辑像素外框。
pub(crate) fn compute_active_frame(
    work_area: WorkAreaRect,
    prefs: &IslandPreferences,
    mode: IslandSurfaceMode,
) -> IslandWindowFrame {
    let effective_mode = match (mode, prefs.drawer_size) {
        (
            IslandSurfaceMode::Expanded {
                content_width: None,
                ..
            },
            Some(saved),
        ) => IslandSurfaceMode::Expanded {
            content_width: Some(f64::from(saved.width)),
            content_height: f64::from(saved.height),
        },
        _ => mode,
    };
    compute_assistant_frame(
        work_area,
        prefs
            .assistant_position
            .unwrap_or_else(default_assistant_position),
        effective_mode,
    )
}

fn main_window_is_fullscreen(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN_WINDOW_LABEL)
        .and_then(|window| window.is_fullscreen().ok())
        .unwrap_or(false)
}

/// 悬浮球是否处于「可托管系统通知」状态（不含勿扰/全屏抑制判定）。
fn is_hosted_for_notifications(app: &AppHandle, prefs: &IslandPreferences) -> bool {
    capability().supported
        && !onboarding_active()
        && prefs.enabled
        && app.get_webview_window(ISLAND_WINDOW_LABEL).is_some()
}

/// 当前是否应由独立悬浮球弹出横幅通知（供试听与 UI 查询）。
#[must_use]
pub fn is_active_for_notifications(app: &AppHandle) -> bool {
    let prefs = crate::connection::runtime().island_preferences();
    is_hosted_for_notifications(app, &prefs)
        && !is_dnd_active(&prefs)
        && !main_window_is_fullscreen(app)
}

/// 投递系统通知到悬浮球。
///
/// 返回 `true` 表示通知已被悬浮球**接管或静默抑制**（勿扰/全屏时返回 `true`，绝不反向弹系统原生通知）；
/// 仅当悬浮球未启用、平台不支持、处于引导期或浮窗不存在时返回 `false`，由调用方回落至系统原生通知。
pub fn deliver_notification(app: &AppHandle, input: IslandNotificationInput) -> bool {
    let prefs = crate::connection::runtime().island_preferences();
    if !is_hosted_for_notifications(app, &prefs) {
        return false;
    }
    if is_dnd_active(&prefs) || main_window_is_fullscreen(app) {
        return true;
    }
    crate::companion_island_ipc::emit_notification(app, input);
    true
}

/// 启动阶段注入应用句柄，并按当前持久化偏好初始化悬浮球浮窗与专属热键。
pub fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let _ = CAPABILITY.get_or_init(detect_capability);
    let prefs = crate::connection::runtime().island_preferences();
    let _ = crate::companion_shortcut::sync_shortcut(app, prefs.quick_shortcut, prefs.enabled);
    sync_with_preferences(app, &prefs);
}

/// 同步悬浮球窗口的原生暗/亮外观，并向双窗口广播最新主题标识。
pub fn sync_theme(theme: &str, is_dark: bool) {
    let Some(app) = APP.get() else {
        return;
    };
    if let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) {
        let target = if theme == crate::desktop_preferences::THEME_SYSTEM {
            None
        } else if is_dark {
            Some(Theme::Dark)
        } else {
            Some(Theme::Light)
        };
        let _ = window.set_theme(target);
    }
    let _ = app.emit(THEME_CHANGED_EVENT, theme);
}

/// 向双窗口广播最新使用模式（日常办公 / 软件工程）。
pub fn sync_presentation_mode(mode: &str) {
    if let Some(app) = APP.get() {
        let _ = app.emit(PRESENTATION_MODE_CHANGED_EVENT, mode);
    }
}

/// 偏好变更后同步独立浮窗可见性、热键与位置，并向所有窗口广播最新偏好。
pub fn apply_preferences(prefs: &IslandPreferences) {
    let Some(app) = APP.get() else {
        return;
    };
    let _ = crate::companion_shortcut::sync_shortcut(app, prefs.quick_shortcut, prefs.enabled);
    sync_with_preferences(app, prefs);
    let _ = app.emit(ISLAND_PREFS_EVENT, prefs);
}

/// 托盘菜单切换悬浮球显隐：写入持久化开关并即时生效。
pub fn toggle_from_tray(app: &AppHandle) {
    if !capability().supported {
        return;
    }
    let runtime = crate::connection::runtime();
    let mut prefs = runtime.island_preferences();
    prefs.enabled = !prefs.enabled;
    if let Ok(saved) = runtime.set_island_preferences(prefs) {
        let _ = crate::companion_shortcut::sync_shortcut(app, saved.quick_shortcut, saved.enabled);
        sync_with_preferences(app, &saved);
        let _ = app.emit(ISLAND_PREFS_EVENT, &saved);
    }
}

/// 唤起主窗口并可选路由至指定动作与设置分区。
pub(crate) fn open_main_window_with_route(
    action: Option<String>,
    settings_section: Option<String>,
    session_id: Option<String>,
) {
    let Some(app) = APP.get() else {
        return;
    };
    crate::desktop_shell::show_main_window(app);
    if let Some(action_name) = action {
        let _ = app.emit_to(
            MAIN_WINDOW_LABEL,
            ISLAND_MAIN_ACTION_EVENT,
            serde_json::json!({
                "action": action_name,
                "sessionId": session_id,
                "settingsSection": settings_section,
            }),
        );
    }
}

fn onboarding_active() -> bool {
    crate::connection::runtime().onboarding_version() == 0
}

/// 引导完成或跳过后重新同步悬浮球显隐状态。
pub fn refresh_visibility(app: &AppHandle) {
    let prefs = crate::connection::runtime().island_preferences();
    sync_with_preferences(app, &prefs);
}

fn sync_with_preferences(app: &AppHandle, prefs: &IslandPreferences) {
    if !capability().supported || !prefs.enabled || onboarding_active() {
        teardown_island_window(app);
        return;
    }
    let Ok((window, created)) = ensure_window(app) else {
        return;
    };
    // 冷启动新建窗口已在 `ensure_window` 中按 `preferred_monitor_geometry` 精确定位，不再二次覆盖回主屏。
    if !created {
        position_window(&window, prefs, current_surface_mode(), false);
    }
    if main_window_is_fullscreen(app) {
        let _ = window.hide();
        return;
    }
    if !created || ISLAND_READY.load(Ordering::SeqCst) {
        let _ = window.show();
    } else {
        spawn_reveal_fallback(app.clone());
    }
}

/// 主窗口进入或退出全屏时同步独立浮窗显隐。
pub fn sync_fullscreen_visibility(app: &AppHandle) {
    let prefs = crate::connection::runtime().island_preferences();
    if !capability().supported || !prefs.enabled || onboarding_active() {
        return;
    }
    let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) else {
        return;
    };
    if main_window_is_fullscreen(app) {
        let _ = window.hide();
    } else if ISLAND_READY.load(Ordering::SeqCst) {
        let _ = window.show();
    }
}

fn release_window_stream_leases() {
    for id in crate::stream_window_router::StreamWindowRouter::shared()
        .release_all_for_window(ISLAND_WINDOW_LABEL)
    {
        crate::conversation::stream::shared().unsubscribe(&id);
    }
}

fn teardown_island_window(app: &AppHandle) {
    if ISLAND_VOICE_ACTIVE.swap(false, Ordering::SeqCst) {
        crate::voice::stop_session_for_owner(ISLAND_WINDOW_LABEL);
    }
    release_window_stream_leases();
    ISLAND_READY.store(false, Ordering::SeqCst);
    crate::companion_shortcut::clear_pending_action();
    crate::companion_island_drag::reset_drag_flags();
    set_surface_mode(IslandSurfaceMode::Collapsed {
        edge_peek: false,
        spec: CollapsedFrameSpec::default(),
    });
    *last_frame_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
    crate::companion_island_ipc::reset_wake_status_off(app);
    if let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) {
        let _ = window.destroy();
    }
}

pub(crate) fn spawn_reveal_fallback(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(READY_REVEAL_TIMEOUT_MS)).await;
        reveal_if_enabled(&app);
    });
}

pub(crate) fn reveal_if_enabled(app: &AppHandle) {
    let prefs = crate::connection::runtime().island_preferences();
    if !capability().supported
        || !prefs.enabled
        || onboarding_active()
        || main_window_is_fullscreen(app)
    {
        return;
    }
    if let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) {
        let _ = window.show();
    }
}

pub(crate) fn ensure_window_ready(app: &AppHandle) -> tauri::Result<(WebviewWindow, bool)> {
    ensure_window(app)
}

fn ensure_window(app: &AppHandle) -> tauri::Result<(WebviewWindow, bool)> {
    if let Some(existing) = app.get_webview_window(ISLAND_WINDOW_LABEL) {
        return Ok((existing, false));
    }
    ISLAND_READY.store(false, Ordering::SeqCst);
    let prefs = crate::connection::runtime().island_preferences();
    let monitor = preferred_monitor_geometry(app, prefs.monitor_id.as_deref());
    let frame = compute_active_frame(
        monitor.logical_work_area(),
        &prefs,
        IslandSurfaceMode::Collapsed {
            edge_peek: false,
            spec: CollapsedFrameSpec::default(),
        },
    );
    let builder = WebviewWindowBuilder::new(
        app,
        ISLAND_WINDOW_LABEL,
        WebviewUrl::App("index.html?surface=island".into()),
    )
    .title("Yino 悬浮球")
    .inner_size(frame.width, frame.height)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    .visible(false)
    .focused(false);
    let window = builder.build()?;
    let phys = monitor.physical_position_for(frame);
    let _ = window.set_position(phys);
    *last_frame_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(frame);
    let _ = yino_webview2_failure::install_media_permission(&window);
    let _ = window.set_theme(crate::window_effects::stored_window_theme_override());
    #[cfg(target_os = "macos")]
    {
        let _ = window.set_visible_on_all_workspaces(true);
    }
    crate::native_drop::install(&window);
    window.on_menu_event(move |win, event| {
        let id = event.id().as_ref();
        if !crate::native_menu::handle_menu_event(win, id) {
            crate::companion_island_menu::handle_menu_event(win.app_handle(), id);
        }
    });
    watch_window_events(&window);
    Ok((window, true))
}

fn watch_window_events(window: &WebviewWindow) {
    let handle = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let app = handle.app_handle().clone();
            let runtime = crate::connection::runtime();
            let mut prefs = runtime.island_preferences();
            if prefs.enabled {
                prefs.enabled = false;
                let saved = runtime
                    .set_island_preferences(prefs.clone())
                    .unwrap_or(prefs);
                let _ = crate::companion_shortcut::sync_shortcut(
                    &app,
                    saved.quick_shortcut,
                    saved.enabled,
                );
                let _ = app.emit(ISLAND_PREFS_EVENT, &saved);
            }
            teardown_island_window(&app);
        }
        WindowEvent::Destroyed => {
            release_window_stream_leases();
        }
        WindowEvent::Moved(_) => {
            record_window_moved();
        }
        WindowEvent::Resized(_) => {
            record_window_resized();
        }
        WindowEvent::ScaleFactorChanged { .. } if !is_interacting() => {
            let prefs = crate::connection::runtime().island_preferences();
            if prefs.enabled {
                position_window(&handle, &prefs, current_surface_mode(), true);
            }
        }
        _ => {}
    });
}

pub(crate) fn remember_actual_frame(pos: PhysicalPosition<i32>, size: PhysicalSize<u32>) {
    let scale = APP
        .get()
        .and_then(|app| app.get_webview_window(ISLAND_WINDOW_LABEL))
        .map(|w| monitor_geometry(&w))
        .unwrap_or_else(MonitorGeometry::fallback);
    let frame = IslandWindowFrame {
        x: ((f64::from(pos.x) - scale.phys_origin_x) / scale.scale).round(),
        y: ((f64::from(pos.y) - scale.phys_origin_y) / scale.scale).round(),
        width: (f64::from(size.width) / scale.scale).round(),
        height: (f64::from(size.height) / scale.scale).round(),
    };
    *last_frame_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(frame);
}

pub(crate) fn position_window(
    window: &WebviewWindow,
    prefs: &IslandPreferences,
    mode: IslandSurfaceMode,
    force: bool,
) {
    let monitor = monitor_geometry(window);
    let frame = compute_active_frame(monitor.logical_work_area(), prefs, mode);
    let previous = {
        let mut slot = last_frame_slot()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if !force && *slot == Some(frame) {
            return;
        }
        slot.replace(frame)
    };
    crate::companion_island_drag::mark_programmatic_move();
    let phys_pos = monitor.physical_position_for(frame);
    // 左/上扩张或从左/上收缩时都先移位置再改尺寸，确保锚定球体全程覆盖指针不瞬时失焦。
    let position_first = previous.is_some_and(|prev| {
        frame.x < prev.x
            || frame.y < prev.y
            || (frame.x > prev.x && frame.width < prev.width)
            || (frame.y > prev.y && frame.height < prev.height)
    });
    let is_expanded = matches!(mode, IslandSurfaceMode::Expanded { .. });
    let work = monitor.logical_work_area();
    let win = window.clone();
    // 在单次主线程回调内原子更新尺寸/位置与缩放约束，避免 Win32 跨帧撕裂或闪烁。
    let _ = window.run_on_main_thread(move || {
        if is_expanded {
            let _ = win.set_resizable(true);
            if position_first {
                let _ = win.set_position(phys_pos);
                let _ = win.set_size(LogicalSize::new(frame.width, frame.height));
            } else {
                let _ = win.set_size(LogicalSize::new(frame.width, frame.height));
                let _ = win.set_position(phys_pos);
            }
            let min_w = EXPANDED_MIN_WIDTH + WINDOW_SHADOW_PAD * 2.0;
            let min_h = EXPANDED_MIN_HEIGHT + WINDOW_SHADOW_PAD * 2.0;
            let max_w = (work.width - EDGE_MARGIN * 2.0)
                .clamp(min_w, EXPANDED_MAX_WIDTH + WINDOW_SHADOW_PAD * 2.0);
            let max_h = (work.height - EDGE_MARGIN * 2.0)
                .clamp(min_h, EXPANDED_MAX_HEIGHT + WINDOW_SHADOW_PAD * 2.0);
            let _ = win.set_min_size(Some(LogicalSize::new(min_w, min_h)));
            let _ = win.set_max_size(Some(LogicalSize::new(max_w, max_h)));
        } else {
            let _ = win.set_min_size(None::<LogicalSize<f64>>);
            let _ = win.set_max_size(None::<LogicalSize<f64>>);
            let _ = win.set_resizable(false);
            if position_first {
                let _ = win.set_position(phys_pos);
                let _ = win.set_size(LogicalSize::new(frame.width, frame.height));
            } else {
                let _ = win.set_size(LogicalSize::new(frame.width, frame.height));
                let _ = win.set_position(phys_pos);
            }
        }
    });
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct MonitorGeometry {
    pub(crate) phys_origin_x: f64,
    pub(crate) phys_origin_y: f64,
    pub(crate) scale: f64,
    logical_width: f64,
    logical_height: f64,
}

impl MonitorGeometry {
    fn from_monitor(monitor: &Monitor) -> Self {
        let area = monitor.work_area();
        let scale = monitor.scale_factor().max(0.5);
        Self {
            phys_origin_x: f64::from(area.position.x),
            phys_origin_y: f64::from(area.position.y),
            scale,
            logical_width: f64::from(area.size.width) / scale,
            logical_height: f64::from(area.size.height) / scale,
        }
    }

    fn fallback() -> Self {
        Self {
            phys_origin_x: 0.0,
            phys_origin_y: 0.0,
            scale: 1.0,
            logical_width: 1440.0,
            logical_height: 900.0,
        }
    }

    pub(crate) fn logical_work_area(self) -> WorkAreaRect {
        WorkAreaRect {
            x: 0.0,
            y: 0.0,
            width: self.logical_width,
            height: self.logical_height,
        }
    }

    pub(crate) fn physical_position_for(self, frame: IslandWindowFrame) -> PhysicalPosition<i32> {
        let px = (self.phys_origin_x + frame.x * self.scale).round();
        let py = (self.phys_origin_y + frame.y * self.scale).round();
        let ix = px.clamp(f64::from(i32::MIN), f64::from(i32::MAX)) as i32;
        let iy = py.clamp(f64::from(i32::MIN), f64::from(i32::MAX)) as i32;
        PhysicalPosition::new(ix, iy)
    }
}

pub(crate) fn monitor_geometry(window: &WebviewWindow) -> MonitorGeometry {
    if let Ok(Some(monitor)) = window.current_monitor() {
        return MonitorGeometry::from_monitor(&monitor);
    }
    if let Ok(Some(monitor)) = window.primary_monitor() {
        return MonitorGeometry::from_monitor(&monitor);
    }
    primary_monitor_geometry(window.app_handle())
}

fn primary_monitor_geometry(app: &AppHandle) -> MonitorGeometry {
    if let Ok(Some(monitor)) = app.primary_monitor() {
        return MonitorGeometry::from_monitor(&monitor);
    }
    MonitorGeometry::fallback()
}

fn preferred_monitor_geometry(app: &AppHandle, monitor_id: Option<&str>) -> MonitorGeometry {
    if let Some(target_id) = monitor_id
        && let Ok(monitors) = app.available_monitors()
    {
        for monitor in monitors {
            if monitor_id_of(&monitor) == target_id {
                return MonitorGeometry::from_monitor(&monitor);
            }
        }
    }
    primary_monitor_geometry(app)
}

fn surface_mode_slot() -> &'static Mutex<IslandSurfaceMode> {
    SURFACE_MODE.get_or_init(|| {
        Mutex::new(IslandSurfaceMode::Collapsed {
            edge_peek: false,
            spec: CollapsedFrameSpec::default(),
        })
    })
}

pub(crate) fn current_surface_mode() -> IslandSurfaceMode {
    *surface_mode_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub(crate) fn set_surface_mode(mode: IslandSurfaceMode) {
    *surface_mode_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = mode;
}

pub(crate) fn mark_island_ready() {
    ISLAND_READY.store(true, Ordering::SeqCst);
}

pub(crate) fn is_island_ready() -> bool {
    ISLAND_READY.load(Ordering::SeqCst)
}

pub(crate) fn set_voice_active_flag(active: bool) {
    ISLAND_VOICE_ACTIVE.store(active, Ordering::SeqCst);
}

fn last_frame_slot() -> &'static Mutex<Option<IslandWindowFrame>> {
    LAST_FRAME.get_or_init(|| Mutex::new(None))
}

/// 复位悬浮球位置与抽屉尺寸至默认值并同步浮窗。
pub fn reset_position() -> Result<IslandPreferences, String> {
    let runtime = crate::connection::runtime();
    let mut prefs = runtime.island_preferences();
    prefs.assistant_position = None;
    prefs.drawer_size = None;
    prefs.monitor_id = None;
    let saved = runtime.set_island_preferences(prefs)?;
    apply_preferences(&saved);
    Ok(saved)
}

/// 从托盘切换 1 小时临时勿扰。
pub fn toggle_dnd_from_tray(app: &AppHandle) {
    let runtime = crate::connection::runtime();
    let mut prefs = runtime.island_preferences();
    if is_dnd_active(&prefs) {
        prefs.dnd_until_ms = None;
    } else {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| u64::try_from(d.as_millis()).unwrap_or(0))
            .unwrap_or(0);
        prefs.dnd_until_ms = Some(now_ms + 3_600_000);
    }
    if let Ok(saved) = runtime.set_island_preferences(prefs) {
        let _ = app.emit(ISLAND_PREFS_EVENT, &saved);
    }
}

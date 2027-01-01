//! 应用系统托盘右击主题浮窗（Windows / macOS）。
//!
//! 经典 Win32 `HMENU` 无法承载素宣/曜石设计令牌、14px 圆角、漫反射阴影、
//! 实时状态徽标与可交互开关，因此在 Windows 与 macOS 上使用独立的透明无边框
//! 置顶 WebView 浮窗承接托盘右键菜单；Linux 继续保留系统原生托盘 `Menu`。

use std::sync::Mutex;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use crate::companion_island_platform::WorkAreaRect;

/// 托盘浮窗窗口标识。
pub const TRAY_MENU_WINDOW_LABEL: &str = "tray-menu";
/// 托盘浮窗状态广播事件名。
pub const TRAY_MENU_STATE_EVENT: &str = "yino://tray-menu-state";

/// 浮窗内容宽度（逻辑像素）。
pub const MENU_CONTENT_WIDTH: f64 = 248.0;
/// 四周透明阴影安全边距（逻辑像素）。
pub const MENU_SHADOW_PAD: f64 = 12.0;
/// 默认内容高度（逻辑像素）。
pub const DEFAULT_CONTENT_HEIGHT: f64 = 276.0;
/// 内容高度下限（逻辑像素）。
pub const MIN_CONTENT_HEIGHT: f64 = 172.0;
/// 内容高度上限（逻辑像素）。
pub const MAX_CONTENT_HEIGHT: f64 = 420.0;

const BLUR_HIDE_GRACE_MS: u64 = 160;
const EDGE_MARGIN: f64 = 6.0;
const MAIN_WINDOW: &str = "main";

static LAST_SHOWN_MS: AtomicU64 = AtomicU64::new(0);
static LAST_ANCHOR: OnceLock<Mutex<Option<(f64, f64)>>> = OnceLock::new();
static LAST_CONTENT_HEIGHT: OnceLock<Mutex<f64>> = OnceLock::new();

/// 推送给托盘浮窗前端的状态快照。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayMenuStateDto {
    /// 当前应用版本号。
    pub version: String,
    /// 当前解析后的主题（`paper` / `obsidian`）。
    pub theme: String,
    /// 主窗口当前是否可见。
    pub main_visible: bool,
    /// 当前平台是否支持桌面悬浮球。
    pub island_supported: bool,
    /// 桌面悬浮球当前是否开启。
    pub island_enabled: bool,
    /// 当前是否处于临时勿扰窗口。
    pub dnd_active: bool,
    /// 临时勿扰剩余分钟数（向上取整）。
    pub dnd_remaining_min: Option<u32>,
    /// 是否存在可更新版本。
    pub update_available: bool,
    /// 可更新的目标版本号。
    pub update_version: Option<String>,
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn last_anchor_slot() -> &'static Mutex<Option<(f64, f64)>> {
    LAST_ANCHOR.get_or_init(|| Mutex::new(None))
}

fn last_height_slot() -> &'static Mutex<f64> {
    LAST_CONTENT_HEIGHT.get_or_init(|| Mutex::new(DEFAULT_CONTENT_HEIGHT))
}

fn clamp_height(height: f64) -> f64 {
    if !height.is_finite() {
        return DEFAULT_CONTENT_HEIGHT;
    }
    height.clamp(MIN_CONTENT_HEIGHT, MAX_CONTENT_HEIGHT)
}

fn resolve_theme(app: &AppHandle) -> String {
    let pref = crate::window_effects::stored_theme_preference();
    if pref == crate::desktop_preferences::THEME_OBSIDIAN {
        return crate::desktop_preferences::THEME_OBSIDIAN.to_owned();
    }
    if pref == crate::desktop_preferences::THEME_PAPER {
        return crate::desktop_preferences::THEME_PAPER.to_owned();
    }
    let is_dark = app
        .get_webview_window(MAIN_WINDOW)
        .and_then(|w| w.theme().ok())
        .is_some_and(|t| t == tauri::Theme::Dark);
    if is_dark {
        crate::desktop_preferences::THEME_OBSIDIAN.to_owned()
    } else {
        crate::desktop_preferences::THEME_PAPER.to_owned()
    }
}

/// 根据托盘点击坐标计算浮窗左上角逻辑坐标，并夹取在工作区内。
#[must_use]
pub fn compute_tray_menu_frame(
    work_area: WorkAreaRect,
    click_x: f64,
    click_y: f64,
    width: f64,
    height: f64,
) -> (f64, f64) {
    let min_x = work_area.x + EDGE_MARGIN;
    let max_x = (work_area.x + work_area.width - width - EDGE_MARGIN).max(min_x);
    let desired_x = click_x - width * 0.5;
    let x = desired_x.clamp(min_x, max_x);

    let min_y = work_area.y + EDGE_MARGIN;
    let max_y = (work_area.y + work_area.height - height - EDGE_MARGIN).max(min_y);
    let is_bottom_half = click_y >= work_area.y + work_area.height * 0.5;
    let desired_y = if is_bottom_half {
        click_y - height
    } else {
        click_y
    };
    let y = desired_y.clamp(min_y, max_y);
    (x, y)
}

/// 采集当前托盘浮窗所需的状态快照。
#[must_use]
pub fn build_state(app: &AppHandle) -> TrayMenuStateDto {
    let prefs = crate::connection::runtime().island_preferences();
    let dnd_active = crate::companion_island::is_dnd_active(&prefs);
    let dnd_remaining_min = if dnd_active {
        prefs.dnd_until_ms.map(|until| {
            let rem_ms = until.saturating_sub(now_unix_ms());
            u32::try_from(rem_ms.div_ceil(60_000)).unwrap_or(u32::MAX)
        })
    } else {
        None
    };
    let main_visible = app
        .get_webview_window(MAIN_WINDOW)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let snap = crate::updater::shared().snapshot();
    let update_available = matches!(
        snap.phase,
        crate::updater::UpdatePhase::Available
            | crate::updater::UpdatePhase::Downloading
            | crate::updater::UpdatePhase::Verifying
            | crate::updater::UpdatePhase::Ready
            | crate::updater::UpdatePhase::Installing
    );
    let update_version = if update_available && !snap.target_version.is_empty() {
        Some(yino_config::normalize_version_tag(&snap.target_version))
    } else {
        None
    };
    TrayMenuStateDto {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        theme: resolve_theme(app),
        main_visible,
        island_supported: crate::companion_island::capability().supported,
        island_enabled: prefs.enabled,
        dnd_active,
        dnd_remaining_min,
        update_available,
        update_version,
    }
}

fn ensure_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(existing) = app.get_webview_window(TRAY_MENU_WINDOW_LABEL) {
        return Ok(existing);
    }
    let total_w = MENU_CONTENT_WIDTH + MENU_SHADOW_PAD * 2.0;
    let total_h = *last_height_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        + MENU_SHADOW_PAD * 2.0;
    let window = WebviewWindowBuilder::new(
        app,
        TRAY_MENU_WINDOW_LABEL,
        WebviewUrl::App("index.html?surface=tray-menu".into()),
    )
    .title("Yino 托盘菜单")
    .inner_size(total_w, total_h)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    .visible(false)
    .focused(false)
    .build()?;
    let _ = window.set_theme(crate::window_effects::stored_window_theme_override());
    let handle = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(false) => {
            let elapsed = now_unix_ms().saturating_sub(LAST_SHOWN_MS.load(Ordering::Acquire));
            if elapsed >= BLUR_HIDE_GRACE_MS {
                let _ = handle.hide();
            }
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = handle.hide();
        }
        _ => {}
    });
    Ok(window)
}

/// 异步预热隐藏托盘浮窗，消除首次右键打开时的冷启动延迟。
pub fn prewarm(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(600)).await;
        let _ = ensure_window(&handle);
    });
}

fn find_monitor_for_point(
    app: &AppHandle,
    point: PhysicalPosition<f64>,
) -> Option<(WorkAreaRect, f64)> {
    let monitors = app.available_monitors().ok()?;
    let found = monitors
        .into_iter()
        .find(|m| {
            let pos = m.position();
            let size = m.size();
            let x0 = f64::from(pos.x);
            let y0 = f64::from(pos.y);
            point.x >= x0
                && point.x <= x0 + f64::from(size.width)
                && point.y >= y0
                && point.y <= y0 + f64::from(size.height)
        })
        .or_else(|| app.primary_monitor().ok().flatten())?;
    let scale = found.scale_factor();
    let wa = found.work_area();
    Some((
        WorkAreaRect {
            x: f64::from(wa.position.x) / scale,
            y: f64::from(wa.position.y) / scale,
            width: f64::from(wa.size.width) / scale,
            height: f64::from(wa.size.height) / scale,
        },
        scale,
    ))
}

fn position_window(window: &WebviewWindow, click_x_phys: f64, click_y_phys: f64, show: bool) {
    let app = window.app_handle();
    let content_h = *last_height_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let total_w = MENU_CONTENT_WIDTH + MENU_SHADOW_PAD * 2.0;
    let total_h = content_h + MENU_SHADOW_PAD * 2.0;
    let point = PhysicalPosition::new(click_x_phys, click_y_phys);
    let Some((wa, scale)) = find_monitor_for_point(app, point) else {
        return;
    };
    let click_x = click_x_phys / scale;
    let click_y = click_y_phys / scale;
    let (log_x, log_y) = compute_tray_menu_frame(wa, click_x, click_y, total_w, total_h);
    let phys_pos = PhysicalPosition::new(
        (log_x * scale).round() as i32,
        (log_y * scale).round() as i32,
    );
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = win.set_size(LogicalSize::new(total_w, total_h));
        let _ = win.set_position(phys_pos);
        if show {
            LAST_SHOWN_MS.store(now_unix_ms(), Ordering::Release);
            let _ = win.show();
            let _ = win.set_focus();
        }
    });
}

/// 在托盘点击坐标处切换浮窗显示状态。
pub fn toggle_at(app: &AppHandle, click_pos: PhysicalPosition<f64>) {
    let Ok(window) = ensure_window(app) else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    *last_anchor_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some((click_pos.x, click_pos.y));
    let state = build_state(app);
    let _ = app.emit_to(TRAY_MENU_WINDOW_LABEL, TRAY_MENU_STATE_EVENT, &state);
    position_window(&window, click_pos.x, click_pos.y, true);
}

/// 隐藏托盘浮窗。
pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(TRAY_MENU_WINDOW_LABEL) {
        let _ = window.hide();
    }
}

/// 同步系统主题到托盘浮窗。
pub fn sync_theme(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(TRAY_MENU_WINDOW_LABEL) {
        let _ = window.set_theme(crate::window_effects::stored_window_theme_override());
        let state = build_state(app);
        let _ = app.emit_to(TRAY_MENU_WINDOW_LABEL, TRAY_MENU_STATE_EVENT, &state);
    }
}

/// Tauri IPC 命令：读取托盘浮窗最新状态快照。
#[tauri::command(async)]
pub fn tray_menu_get_state(app: AppHandle) -> TrayMenuStateDto {
    build_state(&app)
}

/// Tauri IPC 命令：前端测量实际卡片高度后回报，使浮窗像素级贴合内容。
#[tauri::command(async)]
pub fn tray_menu_notify_ready(app: AppHandle, content_height: f64) -> Result<(), String> {
    let clamped = clamp_height(content_height);
    *last_height_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = clamped;
    if let Some(window) = app.get_webview_window(TRAY_MENU_WINDOW_LABEL)
        && window.is_visible().unwrap_or(false)
        && let Some((ax, ay)) = *last_anchor_slot()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    {
        position_window(&window, ax, ay, false);
    }
    Ok(())
}

/// Tauri IPC 命令：主动隐藏托盘浮窗。
#[tauri::command(async)]
pub fn tray_menu_hide(app: AppHandle) -> Result<(), String> {
    hide(&app);
    Ok(())
}

/// Tauri IPC 命令：执行托盘浮窗中的指定动作。
#[tauri::command(async)]
pub fn tray_menu_action(app: AppHandle, action: String) -> Result<TrayMenuStateDto, String> {
    match action.as_str() {
        "show_main" => {
            hide(&app);
            crate::desktop_shell::show_main_window(&app);
        }
        "open_settings" => {
            hide(&app);
            crate::companion_island::open_main_window_with_route(
                Some("open_settings".to_owned()),
                Some("system".to_owned()),
                None,
            );
        }
        "toggle_island" => {
            crate::companion_island::toggle_from_tray(&app);
        }
        "toggle_dnd" => {
            crate::companion_island::toggle_dnd_from_tray(&app);
        }
        "check_update" => {
            hide(&app);
            crate::desktop_shell::trigger_check_updates(&app);
        }
        "quit" => {
            hide(&app);
            app.exit(0);
        }
        _ => return Err(format!("未知托盘动作：{action}")),
    }
    let state = build_state(&app);
    let _ = app.emit_to(TRAY_MENU_WINDOW_LABEL, TRAY_MENU_STATE_EVENT, &state);
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(x: f64, y: f64, width: f64, height: f64) -> WorkAreaRect {
        WorkAreaRect {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn anchors_above_bottom_taskbar_and_clamps_right_edge() {
        let wa = area(0.0, 0.0, 1920.0, 1032.0);
        let (x, y) = compute_tray_menu_frame(wa, 1890.0, 1032.0, 272.0, 300.0);
        assert_eq!(x, 1920.0 - 272.0 - EDGE_MARGIN);
        assert_eq!(y, 1032.0 - 300.0 - EDGE_MARGIN);
    }

    #[test]
    fn anchors_below_top_menu_bar_on_macos() {
        let wa = area(0.0, 25.0, 1440.0, 875.0);
        let (x, y) = compute_tray_menu_frame(wa, 1280.0, 25.0, 272.0, 300.0);
        assert_eq!(x, 1280.0 - 136.0);
        assert_eq!(y, 31.0);
    }

    #[test]
    fn clamps_left_edge_and_negative_monitor_coordinates() {
        let wa = area(-1920.0, 0.0, 1920.0, 1040.0);
        let (x, y) = compute_tray_menu_frame(wa, -1910.0, 1040.0, 272.0, 300.0);
        assert_eq!(x, -1920.0 + EDGE_MARGIN);
        assert_eq!(y, 1040.0 - 300.0 - EDGE_MARGIN);
    }
}

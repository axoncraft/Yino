//! 独立系统级桌面灵动岛的跨窗口 IPC 命令、状态槽与 `--serve` 调试桥分派。
//!
//! 从 `companion_island.rs` 按职责拆出：窗口生命周期与几何定位留在宿主层，
//! 本模块专门负责前端 IPC 入口、双窗状态槽与跨窗口定向事件投递。

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};
use tauri_runtime::ResizeDirection;
use yino_client_core::island_prefs::IslandPreferences;

use crate::companion_island::{
    ISLAND_AUDIO_FALLBACK_EVENT, ISLAND_MAIN_ACTION_EVENT, ISLAND_NOTIFICATION_EVENT,
    ISLAND_PREFS_EVENT, ISLAND_SESSION_CHANGED_EVENT, ISLAND_STATE_EVENT, ISLAND_WAKE_CALL_EVENT,
    ISLAND_WAKE_STATUS_EVENT, ISLAND_WINDOW_LABEL, IslandNotificationInput, MAIN_WINDOW_LABEL,
    capability, ensure_window_ready, is_active_for_notifications, mark_drag_begin,
    mark_island_ready, position_window, reveal_if_enabled, set_surface_mode, set_voice_active_flag,
    spawn_drag_settle_watcher, spawn_reveal_fallback,
};
use crate::companion_island_platform::{
    ALERT_DEFAULT_HEIGHT, CollapsedFrameSpec, EXPANDED_DEFAULT_HEIGHT, IslandSurfaceMode,
};

/// 唤醒通话单调序号，供冷启动与实时事件去重。
static WAKE_CALL_SEQ: AtomicU64 = AtomicU64::new(0);
/// 灵动岛消息通知单调序号，供前端每次新消息重播接收微动画与去重。
static NOTIFICATION_SEQ: AtomicU64 = AtomicU64::new(0);
/// 最近一次主窗口同步来的运行态摘要，供新打开的灵动岛立即水合。
static LATEST_STATE: OnceLock<Mutex<Value>> = OnceLock::new();
/// 冷启尚未被灵动岛消费的唤醒通话载荷（防止窗口新建期丢事件）。
static PENDING_WAKE_CALL: OnceLock<Mutex<Option<Value>>> = OnceLock::new();
/// 灵动岛实时上报的唤醒词监听状态，供「设置 › 系统设置」读取。
static LATEST_WAKE_STATUS: OnceLock<Mutex<Value>> = OnceLock::new();

fn latest_state_slot() -> &'static Mutex<Value> {
    LATEST_STATE.get_or_init(|| Mutex::new(json!({})))
}

fn pending_wake_slot() -> &'static Mutex<Option<Value>> {
    PENDING_WAKE_CALL.get_or_init(|| Mutex::new(None))
}

fn wake_status_slot() -> &'static Mutex<Value> {
    LATEST_WAKE_STATUS.get_or_init(|| {
        Mutex::new(json!({
            "state": "off",
            "engine": "none",
            "detail": "未开启语音唤醒",
        }))
    })
}

/// 关闭灵动岛时复位唤醒监听状态并通知主窗口设置页，防止残留「监听中」旧状态。
pub(crate) fn reset_wake_status_off(app: &AppHandle) {
    let off = json!({
        "state": "off",
        "engine": "none",
        "detail": "未开启语音唤醒",
    });
    *wake_status_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = off.clone();
    let _ = app.emit_to(MAIN_WINDOW_LABEL, ISLAND_WAKE_STATUS_EVENT, off);
}

/// Tauri IPC 命令：灵动岛首帧就绪报到，静默显现并返回待消费的冷启唤醒载荷。
#[tauri::command(async)]
pub fn island_notify_ready(app: AppHandle) -> Result<Value, String> {
    mark_island_ready();
    reveal_if_enabled(&app);
    if let Some(action) = crate::companion_shortcut::take_pending_action() {
        if action == "toggle-chat" {
            let _ = app.emit_to(
                ISLAND_WINDOW_LABEL,
                crate::companion_shortcut::ISLAND_TOGGLE_QUICK_ASK_EVENT,
                (),
            );
        } else {
            let _ = app.emit_to(
                ISLAND_WINDOW_LABEL,
                crate::companion_island_menu::ISLAND_MENU_ACTION_EVENT,
                action,
            );
        }
    }
    let pending = pending_wake_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take();
    Ok(pending.unwrap_or(Value::Null))
}

/// 向独立灵动岛窗口定向投递一条实时消息通知（不抢占系统键盘焦点）。
pub(crate) fn emit_notification(app: &AppHandle, input: IslandNotificationInput) {
    let seq = NOTIFICATION_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let payload = json!({
        "seq": seq,
        "kind": input.kind,
        "tone": input.tone,
        "title": input.title,
        "body": input.body,
        "sessionId": input.session_id,
        "action": input.action,
        "settingsSection": input.settings_section,
        "silent": input.silent,
        "atMs": at_ms,
    });
    if crate::companion_island::is_island_ready() {
        reveal_if_enabled(app);
    }
    let _ = app.emit_to(ISLAND_WINDOW_LABEL, ISLAND_NOTIFICATION_EVENT, payload);
}

/// 形态调整请求参数。
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IslandSurfaceParams {
    /// 是否展开主抽屉。
    pub expanded: bool,
    /// 是否消息横幅。
    pub alert: Option<bool>,
    /// 是否收拢为边缘探头态。
    pub tucked: Option<bool>,
    /// 是否从边缘探头态因鼠标悬停原位滑出。
    pub edge_peek: Option<bool>,
    /// 收起态扇形是否展开（仅 Collapsed 生效）。
    pub fan_open: Option<bool>,
    /// 收起态扇形浮动标签是否可见（仅 Collapsed 生效）。
    pub fan_label: Option<bool>,
    /// 收起态轻气泡实测宽度。
    pub bubble_width: Option<f64>,
    /// 收起态轻气泡实测高度。
    pub bubble_height: Option<f64>,
    /// 展开抽屉内容宽度（可选，未传时读取持久化偏好或默认宽度）。
    pub width: Option<f64>,
    /// 展开或横幅内容高度。
    pub height: Option<f64>,
    /// 是否抢占窗口焦点。
    pub focus: Option<bool>,
}

/// Tauri IPC 命令：调整悬浮球窗口形态（收起 / 边缘探头 / 消息横幅 / 展开抽屉）。
#[tauri::command(async)]
pub fn island_set_surface(app: AppHandle, params: IslandSurfaceParams) -> Result<(), String> {
    let IslandSurfaceParams {
        expanded,
        alert,
        tucked,
        edge_peek,
        fan_open,
        fan_label,
        bubble_width,
        bubble_height,
        width,
        height,
        focus,
    } = params;
    let allow_tuck = tucked.unwrap_or(false) && !crate::companion_island::is_interacting();
    let mode = if expanded {
        IslandSurfaceMode::Expanded {
            content_width: width,
            content_height: height.unwrap_or(EXPANDED_DEFAULT_HEIGHT),
        }
    } else if alert.unwrap_or(false) {
        IslandSurfaceMode::Alert {
            content_height: height.unwrap_or(ALERT_DEFAULT_HEIGHT),
        }
    } else if allow_tuck {
        IslandSurfaceMode::Tucked
    } else {
        IslandSurfaceMode::Collapsed {
            edge_peek: edge_peek.unwrap_or(false),
            spec: CollapsedFrameSpec {
                fan_open: fan_open.unwrap_or(false),
                fan_label: fan_label.unwrap_or(false),
                bubble_width,
                bubble_height,
            },
        }
    };
    set_surface_mode(mode);
    let prefs = crate::connection::runtime().island_preferences();
    if let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) {
        position_window(&window, &prefs, mode, false);
        let should_focus = if expanded {
            focus.unwrap_or(true)
        } else {
            focus.unwrap_or(false)
        };
        if should_focus {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
    Ok(())
}

/// Tauri IPC 命令：向灵动岛发送一条试听/预览消息，验证接收微动画与提示音链路。
#[tauri::command(async)]
pub fn island_test_notification(
    app: AppHandle,
    title: Option<String>,
    body: Option<String>,
    tone: Option<String>,
    silent: Option<bool>,
) -> Result<bool, String> {
    if !is_active_for_notifications(&app) {
        return Ok(false);
    }
    emit_notification(
        &app,
        IslandNotificationInput {
            kind: "test".to_owned(),
            tone: tone
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "ok".to_owned()),
            title: title
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "悬浮球消息预览".to_owned()),
            body: body
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "系统消息将在此轻柔弹出并伴随提示音提醒。".to_owned()),
            session_id: None,
            action: None,
            settings_section: None,
            silent: silent.unwrap_or(false),
        },
    );
    Ok(true)
}

/// Tauri IPC 命令：当灵动岛 WebView 尚未解锁音频时，借道主窗口播放同一套本地合成提示音。
#[tauri::command(async)]
pub fn island_play_audio_fallback(
    app: AppHandle,
    sound: String,
    tone: Option<String>,
) -> Result<(), String> {
    let payload = json!({
        "sound": sound,
        "tone": tone.unwrap_or_else(|| "ok".to_owned()),
    });
    if app.get_webview_window(MAIN_WINDOW_LABEL).is_some() {
        let _ = app.emit_to(MAIN_WINDOW_LABEL, ISLAND_AUDIO_FALLBACK_EVENT, payload);
    }
    Ok(())
}

/// Tauri IPC 命令：开始原生跨屏拖拽灵动岛（受 `draggable` 开关保护）。
#[tauri::command(async)]
pub fn island_begin_drag(app: AppHandle) -> Result<(), String> {
    let prefs = crate::connection::runtime().island_preferences();
    if !prefs.draggable {
        return Ok(());
    }
    let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) else {
        return Ok(());
    };
    mark_drag_begin();
    if let Err(error) = window.start_dragging() {
        crate::companion_island::cancel_drag_state();
        return Err(format!("拖拽悬浮球失败：{error}"));
    }
    spawn_drag_settle_watcher(window);
    Ok(())
}

/// Tauri IPC 命令：前端松手时 0ms 主动完成磁吸与位置落盘。
#[tauri::command(async)]
pub fn island_end_drag(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) {
        crate::companion_island::finish_drag_now(&window);
    }
    Ok(())
}

/// Tauri IPC 命令：开始原生 OS 八向拖拽缩放悬浮球抽屉。
#[tauri::command(async)]
pub fn island_begin_resize(app: AppHandle, direction: String) -> Result<(), String> {
    let dir = match direction.trim().to_ascii_lowercase().as_str() {
        "n" => ResizeDirection::North,
        "s" => ResizeDirection::South,
        "e" => ResizeDirection::East,
        "w" => ResizeDirection::West,
        "nw" => ResizeDirection::NorthWest,
        "ne" => ResizeDirection::NorthEast,
        "sw" => ResizeDirection::SouthWest,
        "se" => ResizeDirection::SouthEast,
        _ => return Err("无效的缩放方向".to_owned()),
    };
    let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) else {
        return Ok(());
    };
    let _ = window.set_resizable(true);
    crate::companion_island::mark_resize_begin();
    if let Err(error) = window.as_ref().window().start_resize_dragging(dir) {
        crate::companion_island::cancel_resize_state();
        return Err(format!("缩放悬浮球失败：{error}"));
    }
    crate::companion_island::spawn_resize_settle_watcher(window);
    Ok(())
}

/// Tauri IPC 命令：前端松手时 0ms 主动持久化抽屉缩放尺寸。
#[tauri::command(async)]
pub fn island_end_resize(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(ISLAND_WINDOW_LABEL) {
        crate::companion_island::finish_resize_now(&window);
    }
    Ok(())
}

/// Tauri IPC 命令：触发唤醒词通话（展开并聚焦灵动岛，冷启动时持久化载荷防丢事件）。
#[tauri::command(async)]
pub fn island_trigger_wake_call(
    app: AppHandle,
    wake_word: Option<String>,
    source: Option<String>,
) -> Result<(), String> {
    let seq = WAKE_CALL_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
    let payload = json!({
        "seq": seq,
        "wakeWord": wake_word.unwrap_or_default(),
        "source": source.unwrap_or_else(|| "wake".to_owned()),
    });

    let runtime = crate::connection::runtime();
    let mut prefs = runtime.island_preferences();
    if capability().supported {
        if !prefs.enabled {
            prefs.enabled = true;
            if let Ok(saved) = runtime.set_island_preferences(prefs.clone()) {
                prefs = saved;
                let _ = app.emit(ISLAND_PREFS_EVENT, &prefs);
            }
        }
        let target_mode = IslandSurfaceMode::Expanded {
            content_width: None,
            content_height: 392.0,
        };
        set_surface_mode(target_mode);
        let ready_before = crate::companion_island::is_island_ready();
        if let Ok((window, created)) = ensure_window_ready(&app) {
            position_window(&window, &prefs, target_mode, created);
            if !created && ready_before {
                let _ = window.show();
                let _ = window.set_focus();
            } else {
                // 窗口正在冷启动：把唤醒载荷存到待消费槽位，待 `island_notify_ready` 原子取走。
                *pending_wake_slot()
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(payload.clone());
                spawn_reveal_fallback(app.clone());
            }
        }
    }
    let _ = app.emit_to(ISLAND_WINDOW_LABEL, ISLAND_WAKE_CALL_EVENT, payload);
    Ok(())
}

/// Tauri IPC 命令：由主窗口向灵动岛同步当前会话、忙碌态与待答问题摘要。
#[tauri::command(async)]
pub fn island_sync_state(app: AppHandle, state: Value) -> Result<(), String> {
    *latest_state_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = state.clone();
    let _ = app.emit_to(ISLAND_WINDOW_LABEL, ISLAND_STATE_EVENT, state);
    Ok(())
}

/// Tauri IPC 命令：灵动岛启动水合时读取主窗口最近一次推送的运行态摘要。
#[tauri::command(async)]
pub fn island_get_state() -> Result<Value, String> {
    Ok(latest_state_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone())
}

/// Tauri IPC 命令：同步灵动岛语音通话活跃态（用于保护主窗收进托盘时不误挂断）。
#[tauri::command(async)]
pub fn island_set_voice_active(active: bool) -> Result<(), String> {
    set_voice_active_flag(active);
    Ok(())
}

/// Tauri IPC 命令：由灵动岛同步语音唤醒词监听器的实时状态给设置页。
#[tauri::command(async)]
pub fn island_sync_wake_status(app: AppHandle, status: Value) -> Result<(), String> {
    *wake_status_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = status.clone();
    let _ = app.emit_to(MAIN_WINDOW_LABEL, ISLAND_WAKE_STATUS_EVENT, status);
    Ok(())
}

/// Tauri IPC 命令：读取灵动岛语音唤醒监听器的最新状态快照。
#[tauri::command(async)]
pub fn island_get_wake_status() -> Result<Value, String> {
    Ok(wake_status_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone())
}

/// Tauri IPC 命令：灵动岛静默通知主窗口刷新工作区/会话/待答提问（不弹起也不抢焦点）。
#[tauri::command(async)]
pub fn island_notify_session_changed(
    app: AppHandle,
    session_id: Option<String>,
) -> Result<(), String> {
    let _ = app.emit_to(
        MAIN_WINDOW_LABEL,
        ISLAND_SESSION_CHANGED_EVENT,
        json!({ "sessionId": session_id }),
    );
    Ok(())
}

/// Tauri IPC 命令：从灵动岛唤起主窗口并导航到指定目标（会话或设置分区）。
#[tauri::command(async)]
pub fn island_open_main(
    app: AppHandle,
    action: String,
    session_id: Option<String>,
    settings_section: Option<String>,
) -> Result<(), String> {
    crate::desktop_shell::show_main_window(&app);
    let _ = app.emit_to(
        MAIN_WINDOW_LABEL,
        ISLAND_MAIN_ACTION_EVENT,
        json!({
            "action": action,
            "sessionId": session_id,
            "settingsSection": settings_section,
        }),
    );
    Ok(())
}

/// 浏览器调试桥的分派入口：保证 `--serve` 模式下偏好与状态命令走同一套实现。
pub(crate) fn dispatch_dev_command(command: &str, args: &Value) -> Option<Result<Value, String>> {
    match command {
        "desktop_set_island_preferences" => {
            let input = match args
                .get("island")
                .cloned()
                .and_then(|value| serde_json::from_value::<IslandPreferences>(value).ok())
            {
                Some(prefs) => prefs,
                None => return Some(Err("参数 island 缺失或类型错误".to_owned())),
            };
            Some(
                crate::desktop_preferences::desktop_set_island_preferences(input)
                    .and_then(|value| serde_json::to_value(value).map_err(|err| err.to_string())),
            )
        }
        "desktop_reset_island_position" => Some(
            crate::desktop_preferences::desktop_reset_island_position()
                .and_then(|value| serde_json::to_value(value).map_err(|err| err.to_string())),
        ),
        "island_notify_ready" => Some(Ok(Value::Null)),
        "island_set_surface"
        | "island_begin_drag"
        | "island_end_drag"
        | "island_begin_resize"
        | "island_end_resize"
        | "island_open_main"
        | "island_notify_session_changed"
        | "island_trigger_wake_call"
        | "island_play_audio_fallback"
        | "island_show_context_menu" => Some(Ok(Value::Null)),
        "island_shortcut_status" => Some(
            serde_json::to_value(crate::companion_shortcut::current_status())
                .map_err(|err| err.to_string()),
        ),
        "clipboard_inspect_summary" => Some(
            crate::clipboard::inspect_summary()
                .and_then(|value| serde_json::to_value(value).map_err(|err| err.to_string())),
        ),
        "clipboard_stage_image" => Some(
            crate::clipboard::stage_image("clipboard.png")
                .and_then(|value| serde_json::to_value(value).map_err(|err| err.to_string())),
        ),
        "screen_capture_capability" => Some(
            serde_json::to_value(crate::screen_capture::detect_capture_capability())
                .map_err(|err| err.to_string()),
        ),
        "screen_capture_region" => Some(Ok(serde_json::json!({
            "status": "unsupported",
            "attachment": null,
            "reason": "浏览器调试模式不支持系统区域截屏，请在桌面客户端窗口中使用",
            "fingerprint": null
        }))),
        "island_test_notification" => Some(Ok(Value::Bool(false))),
        "voice_active_owner" => Some(Ok(
            crate::voice::current_owner().map_or(Value::Null, Value::String)
        )),
        "island_set_voice_active" => {
            if let Some(active) = args.get("active").and_then(Value::as_bool) {
                set_voice_active_flag(active);
            }
            Some(Ok(Value::Null))
        }
        "island_sync_state" => {
            if let Some(state) = args.get("state").cloned() {
                *latest_state_slot()
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner) = state;
            }
            Some(Ok(Value::Null))
        }
        "island_get_state" => Some(island_get_state()),
        "island_sync_wake_status" => {
            if let Some(status) = args.get("status").cloned() {
                *wake_status_slot()
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner) = status;
            }
            Some(Ok(Value::Null))
        }
        "island_get_wake_status" => Some(island_get_wake_status()),
        _ => None,
    }
}

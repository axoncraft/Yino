//! 伴侣浮窗专属全局唤出热键管理与冲突状态回显。
//!
//! 独立于 `desktop_shell.rs` 的主窗口 `ctrl+alt+space` 热键：
//! - 可配置主热键（默认 `Alt + Shift + Space`）负责快捷对话展开/收起；
//! - 伴生全局热键 `Alt + Shift + V`（通话）与 `Alt + Shift + A`（截屏）随悬浮球启停同步注册/注销。

use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use yino_client_core::island_prefs::QuickShortcutPreset;

use crate::companion_island::ISLAND_WINDOW_LABEL;
use crate::companion_island_menu::ISLAND_MENU_ACTION_EVENT;

/// 专属热键触发时发给独立悬浮球窗口的快问开关事件。
pub const ISLAND_TOGGLE_QUICK_ASK_EVENT: &str = "yino://island-toggle-quick-ask";

/// 悬浮球语音通话全局快捷键。
const VOICE_CALL_ACCEL: &str = "alt+shift+v";
/// 悬浮球区域截屏问图全局快捷键。
const SCREEN_SNIP_ACCEL: &str = "alt+shift+a";

/// 热键注册实时状态，供「设置 › 悬浮球」回显是否生效或被其他应用占用。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutRegistrationStatus {
    /// 当前配置的预设档位。
    pub preset: QuickShortcutPreset,
    /// 实际绑定的快捷键加速器字符串。
    pub accelerator: Option<String>,
    /// 是否已成功向操作系统注册。
    pub registered: bool,
    /// 注册失败时的中文冲突原因。
    pub error: Option<String>,
}

impl Default for ShortcutRegistrationStatus {
    fn default() -> Self {
        Self {
            preset: QuickShortcutPreset::Off,
            accelerator: None,
            registered: false,
            error: None,
        }
    }
}

static CURRENT_ACCEL: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static AUX_ACCELS: OnceLock<Mutex<Vec<String>>> = OnceLock::new();
static CURRENT_STATUS: OnceLock<Mutex<ShortcutRegistrationStatus>> = OnceLock::new();
static PENDING_ACTION: OnceLock<Mutex<Option<&'static str>>> = OnceLock::new();

fn accel_slot() -> &'static Mutex<Option<String>> {
    CURRENT_ACCEL.get_or_init(|| Mutex::new(None))
}

fn aux_accels_slot() -> &'static Mutex<Vec<String>> {
    AUX_ACCELS.get_or_init(|| Mutex::new(Vec::new()))
}

fn status_slot() -> &'static Mutex<ShortcutRegistrationStatus> {
    CURRENT_STATUS.get_or_init(|| Mutex::new(ShortcutRegistrationStatus::default()))
}

fn pending_action_slot() -> &'static Mutex<Option<&'static str>> {
    PENDING_ACTION.get_or_init(|| Mutex::new(None))
}

pub(crate) fn take_pending_action() -> Option<&'static str> {
    pending_action_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take()
}

pub(crate) fn clear_pending_action() {
    *pending_action_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
}

fn dispatch_companion_action(app: &AppHandle, action: &'static str) {
    let prefs = crate::connection::runtime().island_preferences();
    if !prefs.enabled || !crate::companion_island::capability().supported {
        return;
    }
    if let Ok((window, created)) = crate::companion_island::ensure_window_ready(app) {
        if created || !crate::companion_island::is_island_ready() {
            *pending_action_slot()
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(action);
            crate::companion_island::spawn_reveal_fallback(app.clone());
            return;
        }
        let _ = window.show();
    }
    if action == "toggle-chat" {
        let _ = app.emit_to(ISLAND_WINDOW_LABEL, ISLAND_TOGGLE_QUICK_ASK_EVENT, ());
    } else {
        let _ = app.emit_to(ISLAND_WINDOW_LABEL, ISLAND_MENU_ACTION_EVENT, action);
    }
}

fn sync_aux_shortcuts(app: &AppHandle, enabled: bool) {
    let existing: Vec<String> = {
        let mut slot = aux_accels_slot()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        std::mem::take(&mut *slot)
    };
    for accel in existing {
        let _ = app.global_shortcut().unregister(accel.as_str());
    }
    if !enabled {
        return;
    }
    let mut registered = Vec::new();
    for (accel, action) in [(VOICE_CALL_ACCEL, "call"), (SCREEN_SNIP_ACCEL, "snip")] {
        let ok = app
            .global_shortcut()
            .on_shortcut(accel, move |app, _shortcut, event| {
                if event.state() == ShortcutState::Pressed {
                    dispatch_companion_action(app, action);
                }
            })
            .is_ok();
        if ok {
            registered.push(accel.to_owned());
        }
    }
    *aux_accels_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = registered;
}

/// 读取当前伴侣专属热键注册状态。
#[must_use]
pub fn current_status() -> ShortcutRegistrationStatus {
    status_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone()
}

/// 按最新预设与开关状态幂等同步系统级热键。
pub fn sync_shortcut(
    app: &AppHandle,
    preset: QuickShortcutPreset,
    enabled: bool,
) -> ShortcutRegistrationStatus {
    sync_aux_shortcuts(app, enabled);

    let target_accel = if enabled {
        preset.as_accelerator()
    } else {
        None
    };
    let unchanged = {
        let cur_accel = accel_slot()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let cur_status = status_slot()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        cur_accel.as_deref() == target_accel
            && cur_status.preset == preset
            && (target_accel.is_some() == cur_status.registered)
            && cur_status.error.is_none()
    };
    if unchanged {
        return current_status();
    }

    let previous = {
        let mut slot = accel_slot()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        slot.take()
    };
    if let Some(old_accel) = previous {
        let _ = app.global_shortcut().unregister(old_accel.as_str());
    }

    let Some(accel) = target_accel else {
        let status = ShortcutRegistrationStatus {
            preset,
            accelerator: preset.as_accelerator().map(str::to_owned),
            registered: false,
            error: None,
        };
        *status_slot()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = status.clone();
        return status;
    };

    let result = app
        .global_shortcut()
        .on_shortcut(accel, |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                dispatch_companion_action(app, "toggle-chat");
            }
        });

    let status = match result {
        Ok(()) => {
            *accel_slot()
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(accel.to_owned());
            ShortcutRegistrationStatus {
                preset,
                accelerator: Some(accel.to_owned()),
                registered: true,
                error: None,
            }
        }
        Err(error) => ShortcutRegistrationStatus {
            preset,
            accelerator: Some(accel.to_owned()),
            registered: false,
            error: Some(format!("快捷键已被其他应用占用或注册失败：{error}")),
        },
    };
    *status_slot()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = status.clone();
    status
}

/// Tauri IPC 命令：查询伴侣专属热键注册状态。
#[tauri::command(async)]
pub fn island_shortcut_status() -> ShortcutRegistrationStatus {
    current_status()
}

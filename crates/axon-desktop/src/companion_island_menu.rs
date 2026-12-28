//! 悬浮球原生操作系统右键菜单（Windows / macOS / Linux 三端浮出窗外、永不裁切）。

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::companion_island::is_dnd_active;
use crate::companion_island::{
    ISLAND_WINDOW_LABEL, apply_preferences, open_main_window_with_route, reset_position,
};

/// 原生右键菜单点击后发给悬浮球窗口的动作事件名。
pub const ISLAND_MENU_ACTION_EVENT: &str = "axon://island-menu-action";

const MENU_CHAT: &str = "assistant-ctx-chat";
const MENU_CALL: &str = "assistant-ctx-call";
const MENU_SNIP: &str = "assistant-ctx-snip";
const MENU_DND: &str = "assistant-ctx-dnd";
const MENU_AUTO_SLEEP: &str = "assistant-ctx-auto-sleep";
const MENU_WAKE: &str = "assistant-ctx-wake";
const MENU_RESET_POS: &str = "assistant-ctx-reset-pos";
const MENU_SETTINGS: &str = "assistant-ctx-settings";
const MENU_MAIN: &str = "assistant-ctx-main";
const MENU_HIDE: &str = "assistant-ctx-hide";

const DND_ONE_HOUR_MS: u64 = 3_600_000;

fn now_unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// 构建悬浮球原生右键菜单。
pub fn build_context_menu<R: tauri::Runtime>(app: &AppHandle<R>) -> Result<Menu<R>, tauri::Error> {
    let prefs = crate::connection::runtime().island_preferences();
    let dnd_active = is_dnd_active(&prefs);

    let chat = MenuItem::with_id(app, MENU_CHAT, "展开对话", true, None::<&str>)?;
    let call = MenuItem::with_id(app, MENU_CALL, "语音通话", true, None::<&str>)?;
    let snip = MenuItem::with_id(app, MENU_SNIP, "区域截屏问图", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let dnd = MenuItem::with_id(
        app,
        MENU_DND,
        if dnd_active {
            "关闭临时勿扰"
        } else {
            "勿扰 1 小时"
        },
        true,
        None::<&str>,
    )?;
    let auto_sleep = MenuItem::with_id(
        app,
        MENU_AUTO_SLEEP,
        if prefs.auto_sleep {
            "关闭贴边自动隐藏"
        } else {
            "开启贴边自动隐藏"
        },
        true,
        None::<&str>,
    )?;
    let wake = MenuItem::with_id(
        app,
        MENU_WAKE,
        if prefs.wake_word_enabled {
            "关闭语音唤醒"
        } else {
            "开启语音唤醒"
        },
        true,
        None::<&str>,
    )?;
    let reset_pos = MenuItem::with_id(
        app,
        MENU_RESET_POS,
        "复位默认位置",
        prefs.draggable,
        None::<&str>,
    )?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let settings = MenuItem::with_id(app, MENU_SETTINGS, "悬浮球设置", true, None::<&str>)?;
    let main_win = MenuItem::with_id(app, MENU_MAIN, "打开主窗口", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, MENU_HIDE, "隐藏悬浮球", true, None::<&str>)?;

    Menu::with_items(
        app,
        &[
            &chat,
            &call,
            &snip,
            &sep1,
            &dnd,
            &auto_sleep,
            &wake,
            &reset_pos,
            &sep2,
            &settings,
            &main_win,
            &hide,
        ],
    )
}

/// 处理悬浮球原生右键菜单项点击事件。
pub fn handle_menu_event(app: &AppHandle, id: &str) {
    match id {
        MENU_CHAT => {
            let _ = app.emit_to(ISLAND_WINDOW_LABEL, ISLAND_MENU_ACTION_EVENT, "chat");
        }
        MENU_CALL => {
            let _ = app.emit_to(ISLAND_WINDOW_LABEL, ISLAND_MENU_ACTION_EVENT, "call");
        }
        MENU_SNIP => {
            let _ = app.emit_to(ISLAND_WINDOW_LABEL, ISLAND_MENU_ACTION_EVENT, "snip");
        }
        MENU_DND => {
            let runtime = crate::connection::runtime();
            let mut prefs = runtime.island_preferences();
            prefs.dnd_until_ms = if is_dnd_active(&prefs) {
                None
            } else {
                Some(now_unix_ms().saturating_add(DND_ONE_HOUR_MS))
            };
            let saved = runtime
                .set_island_preferences(prefs.clone())
                .unwrap_or(prefs);
            apply_preferences(&saved);
        }
        MENU_AUTO_SLEEP => {
            let runtime = crate::connection::runtime();
            let mut prefs = runtime.island_preferences();
            prefs.auto_sleep = !prefs.auto_sleep;
            let saved = runtime
                .set_island_preferences(prefs.clone())
                .unwrap_or(prefs);
            apply_preferences(&saved);
        }
        MENU_WAKE => {
            let runtime = crate::connection::runtime();
            let mut prefs = runtime.island_preferences();
            prefs.wake_word_enabled = !prefs.wake_word_enabled;
            let saved = runtime
                .set_island_preferences(prefs.clone())
                .unwrap_or(prefs);
            apply_preferences(&saved);
        }
        MENU_RESET_POS => {
            let _ = reset_position();
        }
        MENU_SETTINGS => {
            open_main_window_with_route(
                Some("open_settings".to_owned()),
                Some("companion".to_owned()),
                None,
            );
        }
        MENU_MAIN => {
            open_main_window_with_route(None, None, None);
        }
        MENU_HIDE => {
            let runtime = crate::connection::runtime();
            let mut prefs = runtime.island_preferences();
            prefs.enabled = false;
            let saved = runtime
                .set_island_preferences(prefs.clone())
                .unwrap_or(prefs);
            apply_preferences(&saved);
        }
        _ => {}
    }
}

/// Tauri IPC 命令：在当前鼠标位置弹出悬浮球原生右键菜单。
#[tauri::command(async)]
pub fn island_show_context_menu(window: WebviewWindow) -> Result<(), String> {
    let menu = build_context_menu(window.app_handle())
        .map_err(|err| format!("构建悬浮球菜单失败：{err}"))?;
    window
        .popup_menu(&menu)
        .map_err(|err| format!("弹出悬浮球菜单失败：{err}"))
}

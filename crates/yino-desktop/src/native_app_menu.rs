//! macOS 原生顶部应用菜单栏。
//!
//! Windows 与 Linux 保持无边框一体顶栏，不装配原生菜单栏；
//! macOS 挂载标准 `Yino` / `文件` / `编辑` / `视图` / `窗口` 菜单，符合平台交互习惯。

use tauri::AppHandle;
#[cfg(target_os = "macos")]
use tauri::Emitter;

/// 原生应用菜单动作推送给主窗口的事件名。
pub const APP_MENU_ACTION_EVENT: &str = "yino://app-menu-action";

const PREFIX: &str = "app:";

/// 解析 `app:` 菜单标识到前端动作名。
#[must_use]
pub fn parse_action(raw_id: &str) -> Option<&str> {
    match raw_id.strip_prefix(PREFIX)? {
        "about" => Some("about"),
        "settings" => Some("settings"),
        "new-chat" => Some("new_chat"),
        "add-workspace" => Some("add_workspace"),
        "toggle-sidebar" => Some("toggle_sidebar"),
        "command-palette" => Some("command_palette"),
        "nav-chat" => Some("nav_chat"),
        "nav-automation" => Some("nav_automation"),
        "nav-goals" => Some("nav_goals"),
        "nav-memory" => Some("nav_memory"),
        _ => None,
    }
}

/// 分派应用菜单点击事件；命中 `app:` 前缀时返回 `true`。
pub fn handle_menu_event(app: &AppHandle, raw_id: &str) -> bool {
    if raw_id == "app:check-update" {
        crate::desktop_shell::trigger_check_updates(app);
        return true;
    }
    let Some(action) = parse_action(raw_id) else {
        return false;
    };
    crate::desktop_shell::show_main_window(app);
    #[cfg(target_os = "macos")]
    {
        let _ = app.emit_to("main", APP_MENU_ACTION_EVENT, action);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = action;
    }
    true
}

/// 在 macOS 上装配标准原生顶部菜单栏；其他平台为无操作。
#[cfg(target_os = "macos")]
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};

    let about = MenuItem::with_id(app, "app:about", "关于 Yino", true, None::<&str>)?;
    let check_update = MenuItem::with_id(app, "app:check-update", "检查更新…", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "app:settings", "设置…", true, Some("CmdOrCtrl+,"))?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let hide = PredefinedMenuItem::hide(app, Some("隐藏 Yino"))?;
    let hide_others = PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?;
    let show_all = PredefinedMenuItem::show_all(app, Some("全部显示"))?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit = PredefinedMenuItem::quit(app, Some("退出 Yino"))?;
    let app_menu = Submenu::with_items(
        app,
        "Yino",
        true,
        &[
            &about,
            &check_update,
            &settings,
            &sep1,
            &hide,
            &hide_others,
            &show_all,
            &sep2,
            &quit,
        ],
    )?;

    let new_chat = MenuItem::with_id(app, "app:new-chat", "新建对话", true, Some("CmdOrCtrl+N"))?;
    let add_ws = MenuItem::with_id(
        app,
        "app:add-workspace",
        "添加工作区…",
        true,
        Some("CmdOrCtrl+O"),
    )?;
    let file_sep = PredefinedMenuItem::separator(app)?;
    let close_win = PredefinedMenuItem::close_window(app, Some("关闭窗口"))?;
    let file_menu = Submenu::with_items(
        app,
        "文件",
        true,
        &[&new_chat, &add_ws, &file_sep, &close_win],
    )?;

    let edit_menu = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("撤销"))?,
            &PredefinedMenuItem::redo(app, Some("重做"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("剪切"))?,
            &PredefinedMenuItem::copy(app, Some("复制"))?,
            &PredefinedMenuItem::paste(app, Some("粘贴"))?,
            &PredefinedMenuItem::select_all(app, Some("全选"))?,
        ],
    )?;

    let palette = MenuItem::with_id(
        app,
        "app:command-palette",
        "命令面板",
        true,
        Some("CmdOrCtrl+K"),
    )?;
    let sidebar = MenuItem::with_id(
        app,
        "app:toggle-sidebar",
        "切换侧栏",
        true,
        Some("CmdOrCtrl+B"),
    )?;
    let view_sep = PredefinedMenuItem::separator(app)?;
    let nav_chat = MenuItem::with_id(app, "app:nav-chat", "对话", true, None::<&str>)?;
    let nav_auto = MenuItem::with_id(app, "app:nav-automation", "自动化任务", true, None::<&str>)?;
    let nav_goals = MenuItem::with_id(app, "app:nav-goals", "目标看板", true, None::<&str>)?;
    let nav_mem = MenuItem::with_id(app, "app:nav-memory", "记忆管理", true, None::<&str>)?;
    let view_sep2 = PredefinedMenuItem::separator(app)?;
    let fullscreen = PredefinedMenuItem::fullscreen(app, Some("进入全屏"))?;
    let view_menu = Submenu::with_items(
        app,
        "视图",
        true,
        &[
            &palette,
            &sidebar,
            &view_sep,
            &nav_chat,
            &nav_auto,
            &nav_goals,
            &nav_mem,
            &view_sep2,
            &fullscreen,
        ],
    )?;

    let window_menu = Submenu::with_items(
        app,
        "窗口",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("最小化"))?,
            &PredefinedMenuItem::maximize(app, Some("缩放"))?,
        ],
    )?;

    let menu = Menu::with_items(
        app,
        &[&app_menu, &file_menu, &edit_menu, &view_menu, &window_menu],
    )?;
    app.set_menu(menu)?;
    app.on_menu_event(|handle, event| {
        let _ = handle_menu_event(handle, event.id().as_ref());
    });
    Ok(())
}

/// 非 macOS 平台不装配系统顶部菜单栏。
#[cfg(not(target_os = "macos"))]
pub fn install(_app: &AppHandle) -> tauri::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_action;

    #[test]
    fn parses_known_app_menu_actions() {
        assert_eq!(parse_action("app:settings"), Some("settings"));
        assert_eq!(parse_action("app:new-chat"), Some("new_chat"));
        assert_eq!(parse_action("app:command-palette"), Some("command_palette"));
        assert_eq!(parse_action("tray-show"), None);
        assert_eq!(parse_action("app:unknown"), None);
    }
}

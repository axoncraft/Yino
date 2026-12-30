//! 桌面端通用原生上下文菜单底座（基于 Tauri 2 `window.popup_menu`）。
//!
//! 统一承载正文选区、输入框、右栏标签页、「用其他应用打开」与侧栏会话/工作区行的右键菜单：
//! 自动继承操作系统原生材质与圆角，且可浮出窗口边缘、永不裁切。

use serde::Deserialize;
use serde_json::json;
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{Emitter, WebviewWindow};

/// 原生上下文菜单点击事件名（定向投递到弹出菜单的窗口）。
pub const NATIVE_MENU_ACTION_EVENT: &str = "yino://native-menu-action";

/// 菜单项前缀，用于与托盘菜单、应用菜单、悬浮球菜单区分。
const ITEM_PREFIX: &str = "ctx:";

/// 单条原生上下文菜单输入。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeMenuItemInput {
    /// 业务动作标识（回传时原样携带）。
    pub id: String,
    /// 显示文本。
    pub label: String,
    /// 是否可点击；缺省为 `true`。
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    /// 若提供则为勾选菜单项（`CheckMenuItem`）。
    #[serde(default)]
    pub checked: Option<bool>,
    /// 可选快捷键提示（仅在合法 ASCII accelerator 时传给原生菜单）。
    #[serde(default)]
    pub shortcut: Option<String>,
    /// 是否在该项之前插入分隔线。
    #[serde(default)]
    pub separator_before: bool,
}

const fn default_enabled() -> bool {
    true
}

/// 解析原生菜单事件 ID：`ctx:{token}:{item_id}` -> `(token, item_id)`。
#[must_use]
pub fn parse_menu_id(raw_id: &str) -> Option<(&str, &str)> {
    let rest = raw_id.strip_prefix(ITEM_PREFIX)?;
    let (token, item_id) = rest.split_once(':')?;
    if token.is_empty() || item_id.is_empty() {
        return None;
    }
    Some((token, item_id))
}

/// 在窗口的 `on_menu_event` 回调中分派通用上下文菜单事件。
///
/// 命中 `ctx:` 前缀时向对应窗口推送 [`NATIVE_MENU_ACTION_EVENT`] 并返回 `true`。
pub fn handle_menu_event(window: &tauri::Window, raw_id: &str) -> bool {
    let Some((token, item_id)) = parse_menu_id(raw_id) else {
        return false;
    };
    let _ = window.emit_to(
        window.label(),
        NATIVE_MENU_ACTION_EVENT,
        json!({
            "token": token,
            "id": item_id,
        }),
    );
    true
}

fn sanitize_accelerator(raw: Option<&str>) -> Option<&str> {
    let value = raw?.trim();
    if value.is_empty() || !value.is_ascii() {
        return None;
    }
    Some(value)
}

/// 构建并弹出通用原生上下文菜单。
#[tauri::command(async)]
pub fn desktop_show_context_menu(
    window: WebviewWindow,
    token: String,
    items: Vec<NativeMenuItemInput>,
) -> Result<(), String> {
    if token.trim().is_empty() {
        return Err("菜单令牌不能为空".to_owned());
    }
    if items.is_empty() {
        return Ok(());
    }

    let menu = Menu::new(&window).map_err(|error| format!("创建原生菜单失败：{error}"))?;
    for item in items {
        if item.separator_before {
            let sep = PredefinedMenuItem::separator(&window)
                .map_err(|error| format!("创建菜单分隔线失败：{error}"))?;
            menu.append(&sep)
                .map_err(|error| format!("追加菜单分隔线失败：{error}"))?;
        }
        let wire_id = format!("{ITEM_PREFIX}{token}:{}", item.id);
        let accel = sanitize_accelerator(item.shortcut.as_deref());
        if let Some(checked) = item.checked {
            let built = match CheckMenuItem::with_id(
                &window,
                &wire_id,
                &item.label,
                item.enabled,
                checked,
                accel,
            ) {
                Ok(entry) => entry,
                Err(_) if accel.is_some() => CheckMenuItem::with_id(
                    &window,
                    &wire_id,
                    &item.label,
                    item.enabled,
                    checked,
                    None::<&str>,
                )
                .map_err(|error| format!("创建勾选菜单项失败：{error}"))?,
                Err(error) => return Err(format!("创建勾选菜单项失败：{error}")),
            };
            let as_ref: &dyn IsMenuItem<tauri::Wry> = &built;
            menu.append(as_ref)
                .map_err(|error| format!("追加菜单项失败：{error}"))?;
        } else {
            let built = match MenuItem::with_id(&window, &wire_id, &item.label, item.enabled, accel)
            {
                Ok(entry) => entry,
                Err(_) if accel.is_some() => {
                    MenuItem::with_id(&window, &wire_id, &item.label, item.enabled, None::<&str>)
                        .map_err(|error| format!("创建菜单项失败：{error}"))?
                }
                Err(error) => return Err(format!("创建菜单项失败：{error}")),
            };
            let as_ref: &dyn IsMenuItem<tauri::Wry> = &built;
            menu.append(as_ref)
                .map_err(|error| format!("追加菜单项失败：{error}"))?;
        }
    }

    window
        .popup_menu(&menu)
        .map_err(|error| format!("弹出原生菜单失败：{error}"))
}

#[cfg(test)]
mod tests {
    use super::{parse_menu_id, sanitize_accelerator};

    #[test]
    fn parses_valid_context_menu_ids() {
        assert_eq!(parse_menu_id("ctx:tok1:copy"), Some(("tok1", "copy")));
        assert_eq!(
            parse_menu_id("ctx:abc:open_with:0"),
            Some(("abc", "open_with:0"))
        );
    }

    #[test]
    fn rejects_non_context_or_malformed_menu_ids() {
        assert_eq!(parse_menu_id("tray-show"), None);
        assert_eq!(parse_menu_id("app:settings"), None);
        assert_eq!(parse_menu_id("ctx:"), None);
        assert_eq!(parse_menu_id("ctx:onlytoken"), None);
        assert_eq!(parse_menu_id("ctx::item"), None);
        assert_eq!(parse_menu_id("ctx:tok:"), None);
    }

    #[test]
    fn sanitizes_accelerator_strings() {
        assert_eq!(sanitize_accelerator(Some("Ctrl+C")), Some("Ctrl+C"));
        assert_eq!(sanitize_accelerator(Some("  ")), None);
        assert_eq!(sanitize_accelerator(Some("⌘C")), None);
        assert_eq!(sanitize_accelerator(None), None);
    }
}

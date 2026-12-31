//! `yino://` 桌面协议深链解析、单实例接管与用户级协议注册。
//!
//! 支持格式：
//! - `yino://session/<sessionId>`
//! - `yino://settings/<section>`
//! - `yino://new-chat`

use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// 推送给主窗口的深链事件名。
pub const DEEP_LINK_EVENT: &str = "yino://deep-link";

/// 解析后的深链动作。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkAction {
    /// 动作类型：`open_session` / `open_settings` / `new_chat`。
    pub action: String,
    /// 会话标识（`open_session`）。
    pub session_id: Option<String>,
    /// 设置分区标识（`open_settings`）。
    pub settings_section: Option<String>,
}

/// 深链协议注册状态。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkStatusDto {
    /// 当前平台是否支持用户级一键注册。
    pub supported: bool,
    /// 是否已注册。
    pub registered: bool,
    /// 协议名。
    pub scheme: String,
}

static PENDING_ACTION: OnceLock<Mutex<Option<DeepLinkAction>>> = OnceLock::new();

/// 解析 `yino://` 深链 URL。
#[must_use]
pub fn parse_deep_link(raw: &str) -> Option<DeepLinkAction> {
    let trimmed = raw.trim();
    let rest = trimmed.strip_prefix("yino://")?;
    let clean = rest.split(['?', '#']).next().unwrap_or(rest);
    let mut parts = clean.split('/').filter(|part| !part.is_empty());
    let head = parts.next()?;
    match head {
        "session" => {
            let id = parts.next()?.trim();
            if id.is_empty() {
                return None;
            }
            Some(DeepLinkAction {
                action: "open_session".to_owned(),
                session_id: Some(id.to_owned()),
                settings_section: None,
            })
        }
        "settings" => {
            let section = parts.next()?.trim();
            if section.is_empty() {
                return None;
            }
            Some(DeepLinkAction {
                action: "open_settings".to_owned(),
                session_id: None,
                settings_section: Some(section.to_owned()),
            })
        }
        "new-chat" => Some(DeepLinkAction {
            action: "new_chat".to_owned(),
            session_id: None,
            settings_section: None,
        }),
        _ => None,
    }
}

/// 启动初期从 argv 收集待消费深链（不触发窗口操作）。
pub fn capture_initial_args(args: &[String]) {
    for arg in args {
        if let Some(action) = parse_deep_link(arg) {
            let mut slot = PENDING_ACTION
                .get_or_init(|| Mutex::new(None))
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            *slot = Some(action);
            break;
        }
    }
}

/// 第二实例传入参数时消费深链并投递到主窗口。
pub fn handle_args(app: &AppHandle, args: &[String]) -> bool {
    for arg in args {
        if let Some(action) = parse_deep_link(arg) {
            crate::desktop_shell::show_main_window(app);
            let _ = app.emit_to("main", DEEP_LINK_EVENT, action);
            return true;
        }
    }
    false
}

/// 读取并消费冷启动暂存的深链动作。
#[tauri::command(async)]
pub fn desktop_take_pending_deep_link() -> Option<DeepLinkAction> {
    PENDING_ACTION
        .get_or_init(|| Mutex::new(None))
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take()
}

fn resolve_target_command() -> Result<(String, bool), String> {
    if let Ok((launcher, needs_desktop_arg)) =
        crate::connection::relaunch::resolve_desktop_launcher()
        && launcher.is_file()
    {
        return Ok((launcher.to_string_lossy().to_string(), needs_desktop_arg));
    }
    let exe = std::env::current_exe().map_err(|error| format!("无法解析可执行路径：{error}"))?;
    Ok((exe.to_string_lossy().to_string(), false))
}

#[cfg(target_os = "windows")]
mod platform {
    use super::{DeepLinkStatusDto, resolve_target_command};
    use std::process::Command;

    const SCHEME_KEY: &str = r"HKCU\Software\Classes\yino";
    const CMD_KEY: &str = r"HKCU\Software\Classes\yino\shell\open\command";

    pub fn status() -> DeepLinkStatusDto {
        let mut cmd = Command::new("reg.exe");
        cmd.args(["query", CMD_KEY, "/ve"]);
        let registered = crate::process::run_output(&mut cmd)
            .map(|out| out.status.success())
            .unwrap_or(false);
        DeepLinkStatusDto {
            supported: true,
            registered,
            scheme: "yino".to_owned(),
        }
    }

    pub fn register() -> Result<DeepLinkStatusDto, String> {
        let (target, is_launcher) = resolve_target_command()?;
        let open_cmd = if is_launcher {
            format!("\"{target}\" desktop \"%1\"")
        } else {
            format!("\"{target}\" \"%1\"")
        };
        let mut k1 = Command::new("reg.exe");
        k1.args(["add", SCHEME_KEY, "/ve", "/d", "URL:Yino Protocol", "/f"]);
        let _ = crate::process::run_output(&mut k1);

        let mut k2 = Command::new("reg.exe");
        k2.args(["add", SCHEME_KEY, "/v", "URL Protocol", "/d", "", "/f"]);
        let _ = crate::process::run_output(&mut k2);

        let mut k3 = Command::new("reg.exe");
        k3.args(["add", CMD_KEY, "/ve", "/d", &open_cmd, "/f"]);
        let out = crate::process::run_output(&mut k3)
            .map_err(|error| format!("注册深链协议失败：{error}"))?;
        if !out.status.success() {
            return Err(format!(
                "注册深链协议失败：{}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        Ok(status())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::DeepLinkStatusDto;

    pub fn status() -> DeepLinkStatusDto {
        DeepLinkStatusDto {
            supported: true,
            registered: true,
            scheme: "yino".to_owned(),
        }
    }

    pub fn register() -> Result<DeepLinkStatusDto, String> {
        Ok(status())
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::{DeepLinkStatusDto, resolve_target_command};
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;

    fn desktop_file() -> Result<PathBuf, String> {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or_else(|| "无法解析 HOME 目录".to_owned())?;
        Ok(home
            .join(".local")
            .join("share")
            .join("applications")
            .join("yino-desktop-url.desktop"))
    }

    pub fn status() -> DeepLinkStatusDto {
        let registered = desktop_file().map(|p| p.is_file()).unwrap_or(false);
        DeepLinkStatusDto {
            supported: true,
            registered,
            scheme: "yino".to_owned(),
        }
    }

    pub fn register() -> Result<DeepLinkStatusDto, String> {
        let path = desktop_file()?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("创建 applications 目录失败：{error}"))?;
        }
        let (target, is_launcher) = resolve_target_command()?;
        let exec = if is_launcher {
            format!("\"{target}\" desktop %u")
        } else {
            format!("\"{target}\" %u")
        };
        let body = format!(
            "[Desktop Entry]\nType=Application\nName=Yino\nExec={exec}\nNoDisplay=true\nMimeType=x-scheme-handler/yino;\n"
        );
        fs::write(&path, body).map_err(|error| format!("写入协议描述文件失败：{error}"))?;
        let mut mime_cmd = Command::new("xdg-mime");
        mime_cmd.args([
            "default",
            "yino-desktop-url.desktop",
            "x-scheme-handler/yino",
        ]);
        let _ = crate::process::run_output(&mut mime_cmd);
        Ok(status())
    }
}

/// 查询 `yino://` 深链协议注册状态。
#[tauri::command(async)]
pub fn desktop_deep_link_status() -> DeepLinkStatusDto {
    platform::status()
}

/// 注册 `yino://` 深链协议（用户级，无需管理员权限）。
#[tauri::command(async)]
pub fn desktop_register_deep_link() -> Result<DeepLinkStatusDto, String> {
    platform::register()
}

#[cfg(test)]
mod tests {
    use super::parse_deep_link;

    #[test]
    fn parses_supported_deep_links() {
        let session = parse_deep_link("yino://session/01ABC123").expect("应解析 session 深链");
        assert_eq!(session.action, "open_session");
        assert_eq!(session.session_id.as_deref(), Some("01ABC123"));

        let settings =
            parse_deep_link("yino://settings/system?ref=cli").expect("应解析 settings 深链");
        assert_eq!(settings.action, "open_settings");
        assert_eq!(settings.settings_section.as_deref(), Some("system"));

        let new_chat = parse_deep_link("yino://new-chat").expect("应解析 new-chat 深链");
        assert_eq!(new_chat.action, "new_chat");
    }

    #[test]
    fn rejects_invalid_deep_links() {
        assert_eq!(parse_deep_link("https://example.com"), None);
        assert_eq!(parse_deep_link("yino://"), None);
        assert_eq!(parse_deep_link("yino://session/"), None);
        assert_eq!(parse_deep_link("yino://unknown/123"), None);
    }
}

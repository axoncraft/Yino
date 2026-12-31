//! 跨平台开机自启动与静默驻留托盘（零新增依赖、零 `unsafe_code`）。
//!
//! 统一优先指向稳定 launcher 入口（`yino-launcher desktop [--minimized]`），
//! 版本升级换目录后自启动项仍持续有效。

use serde::Serialize;

/// 开机自启动状态读数。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartStatusDto {
    /// 当前平台是否支持开机自启动。
    pub supported: bool,
    /// 当前是否已启用。
    pub enabled: bool,
    /// 是否携带 `--minimized` 静默驻留托盘。
    pub minimized: bool,
    /// 实际登记的可执行入口描述（不包含本机敏感凭据）。
    pub target_path: String,
    /// 不支持或不可用时的中文原因说明。
    pub reason: Option<String>,
}

/// 解析自启动启动命令目标（优先无窗桌面 launcher）。
fn resolve_launch_target() -> Result<(String, bool), String> {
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
    use super::{AutostartStatusDto, resolve_launch_target};
    use std::process::Command;

    const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const VALUE_NAME: &str = "YinoDesktop";

    pub fn status() -> AutostartStatusDto {
        let (target_path, _is_launcher) = resolve_launch_target().unwrap_or_default();
        let mut cmd = Command::new("reg.exe");
        cmd.args(["query", RUN_KEY, "/v", VALUE_NAME]);
        match crate::process::run_output(&mut cmd) {
            Ok(out) if out.status.success() => {
                let text = String::from_utf8_lossy(&out.stdout);
                let minimized = text.contains("--minimized");
                AutostartStatusDto {
                    supported: true,
                    enabled: true,
                    minimized,
                    target_path,
                    reason: None,
                }
            }
            _ => AutostartStatusDto {
                supported: true,
                enabled: false,
                minimized: true,
                target_path,
                reason: None,
            },
        }
    }

    pub fn set(enabled: bool, minimized: bool) -> Result<AutostartStatusDto, String> {
        if !enabled {
            let mut cmd = Command::new("reg.exe");
            cmd.args(["delete", RUN_KEY, "/v", VALUE_NAME, "/f"]);
            let _ = crate::process::run_output(&mut cmd);
            return Ok(status());
        }
        let (target, is_launcher) = resolve_launch_target()?;
        let mut value = if is_launcher {
            format!("\"{target}\" desktop")
        } else {
            format!("\"{target}\"")
        };
        if minimized {
            value.push_str(" --minimized");
        }
        let mut cmd = Command::new("reg.exe");
        cmd.args([
            "add", RUN_KEY, "/v", VALUE_NAME, "/t", "REG_SZ", "/d", &value, "/f",
        ]);
        let out = crate::process::run_output(&mut cmd)
            .map_err(|error| format!("写入自启动注册表失败：{error}"))?;
        if !out.status.success() {
            return Err(format!(
                "写入自启动失败：{}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        Ok(status())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{AutostartStatusDto, resolve_launch_target};
    use std::fs;
    use std::path::PathBuf;

    fn plist_path() -> Result<PathBuf, String> {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or_else(|| "无法解析 HOME 目录".to_owned())?;
        Ok(home
            .join("Library")
            .join("LaunchAgents")
            .join("com.yino.desktop.plist"))
    }

    pub fn status() -> AutostartStatusDto {
        let (target_path, _) = resolve_launch_target().unwrap_or_default();
        let Ok(path) = plist_path() else {
            return AutostartStatusDto {
                supported: false,
                enabled: false,
                minimized: true,
                target_path,
                reason: Some("无法定位 LaunchAgents 目录".to_owned()),
            };
        };
        match fs::read_to_string(&path) {
            Ok(content) => AutostartStatusDto {
                supported: true,
                enabled: true,
                minimized: content.contains("--minimized"),
                target_path,
                reason: None,
            },
            Err(_) => AutostartStatusDto {
                supported: true,
                enabled: false,
                minimized: true,
                target_path,
                reason: None,
            },
        }
    }

    pub fn set(enabled: bool, minimized: bool) -> Result<AutostartStatusDto, String> {
        let path = plist_path()?;
        if !enabled {
            let _ = fs::remove_file(&path);
            return Ok(status());
        }
        let (target, is_launcher) = resolve_launch_target()?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("创建 LaunchAgents 目录失败：{error}"))?;
        }
        let escaped_target = target
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
            .replace('\'', "&apos;");
        let mut args_xml = format!("    <string>{escaped_target}</string>\n");
        if is_launcher {
            args_xml.push_str("    <string>desktop</string>\n");
        }
        if minimized {
            args_xml.push_str("    <string>--minimized</string>\n");
        }
        let plist = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
             <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
             <plist version=\"1.0\">\n<dict>\n\
               <key>Label</key><string>com.yino.desktop</string>\n\
               <key>ProgramArguments</key>\n  <array>\n{args_xml}  </array>\n\
               <key>RunAtLoad</key><true/>\n\
             </dict>\n</plist>\n"
        );
        fs::write(&path, plist).map_err(|error| format!("写入自启动 plist 失败：{error}"))?;
        Ok(status())
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::{AutostartStatusDto, resolve_launch_target};
    use std::fs;
    use std::path::PathBuf;

    fn desktop_entry_path() -> Result<PathBuf, String> {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
            .ok_or_else(|| "无法解析配置目录".to_owned())?;
        Ok(base.join("autostart").join("yino-desktop.desktop"))
    }

    pub fn status() -> AutostartStatusDto {
        let (target_path, _) = resolve_launch_target().unwrap_or_default();
        let Ok(path) = desktop_entry_path() else {
            return AutostartStatusDto {
                supported: false,
                enabled: false,
                minimized: true,
                target_path,
                reason: Some("无法定位 autostart 目录".to_owned()),
            };
        };
        match fs::read_to_string(&path) {
            Ok(content) => AutostartStatusDto {
                supported: true,
                enabled: true,
                minimized: content.contains("--minimized"),
                target_path,
                reason: None,
            },
            Err(_) => AutostartStatusDto {
                supported: true,
                enabled: false,
                minimized: true,
                target_path,
                reason: None,
            },
        }
    }

    pub fn set(enabled: bool, minimized: bool) -> Result<AutostartStatusDto, String> {
        let path = desktop_entry_path()?;
        if !enabled {
            let _ = fs::remove_file(&path);
            return Ok(status());
        }
        let (target, is_launcher) = resolve_launch_target()?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("创建 autostart 目录失败：{error}"))?;
        }
        let mut exec_line = if is_launcher {
            format!("\"{target}\" desktop")
        } else {
            format!("\"{target}\"")
        };
        if minimized {
            exec_line.push_str(" --minimized");
        }
        let body = format!(
            "[Desktop Entry]\nType=Application\nName=Yino\nExec={exec_line}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"
        );
        fs::write(&path, body).map_err(|error| format!("写入 autostart 文件失败：{error}"))?;
        Ok(status())
    }
}

/// 读取当前开机自启动状态。
#[tauri::command(async)]
pub fn desktop_autostart_status() -> AutostartStatusDto {
    platform::status()
}

/// 开启或关闭开机自启动。
#[tauri::command(async)]
pub fn desktop_set_autostart(enabled: bool, minimized: bool) -> Result<AutostartStatusDto, String> {
    platform::set(enabled, minimized)
}

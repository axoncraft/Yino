//! 跨平台区域截屏问图（Snip-to-Ask）。
//!
//! 零 `unsafe_code`、零新增 Cargo 依赖：
//! - Windows：记录截图前剪贴板图片指纹，拉起系统原生 `ms-screenclip:`，轮询新图并用 `png_encode` 编码后经 `attachment::stage` 暂存；
//! - macOS：调用 `/usr/sbin/screencapture -i -x <tmp.png>`；
//! - Linux X11：按顺序探测 `gnome-screenshot` / `xfce4-screenshooter` / `scrot`；Wayland 下显式返回不支持。

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::companion_island::ISLAND_WINDOW_LABEL;
use crate::conversation::attachment::StagedAttachment;

static CAPTURE_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

struct CaptureActiveGuard;

impl Drop for CaptureActiveGuard {
    fn drop(&mut self) {
        CAPTURE_IN_PROGRESS.store(false, Ordering::SeqCst);
    }
}

/// 区域截屏能力探测结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenCaptureCapability {
    /// 当前运行环境是否支持区域截屏问图。
    pub supported: bool,
    /// 平台标识。
    pub platform: String,
    /// 不支持时的中文说明。
    pub reason: Option<String>,
}

/// 区域截屏执行结果。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenCaptureResult {
    /// 状态：`captured` / `cancelled` / `unsupported`。
    pub status: String,
    /// 截屏成功后暂存的附件信息。
    pub attachment: Option<StagedAttachment>,
    /// 取消或不支持时的说明。
    pub reason: Option<String>,
    /// 截图指纹（Windows 路径返回，供剪贴板感知芯片忽略本次刚截的图）。
    #[serde(default)]
    pub fingerprint: Option<String>,
}

/// 探测当前环境的区域截屏能力。
#[must_use]
pub fn detect_capture_capability() -> ScreenCaptureCapability {
    #[cfg(target_os = "windows")]
    {
        ScreenCaptureCapability {
            supported: true,
            platform: "windows".to_owned(),
            reason: None,
        }
    }
    #[cfg(target_os = "macos")]
    {
        let available = std::path::Path::new("/usr/sbin/screencapture").is_file();
        ScreenCaptureCapability {
            supported: available,
            platform: "macos".to_owned(),
            reason: (!available).then(|| "未找到系统 screencapture 工具".to_owned()),
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let is_wayland = std::env::var("XDG_SESSION_TYPE")
            .map(|v| v.eq_ignore_ascii_case("wayland"))
            .unwrap_or(false)
            || (std::env::var("WAYLAND_DISPLAY").is_ok() && std::env::var("DISPLAY").is_err());
        if is_wayland {
            return ScreenCaptureCapability {
                supported: false,
                platform: "linux-wayland".to_owned(),
                reason: Some(
                    "当前 Wayland 环境暂不支持静默区域截屏，可先截图后从剪贴板导入".to_owned(),
                ),
            };
        }
        let has_tool = find_linux_capture_tool().is_some();
        ScreenCaptureCapability {
            supported: has_tool,
            platform: "linux-x11".to_owned(),
            reason: (!has_tool).then(|| {
                "未检测到 gnome-screenshot、xfce4-screenshooter 或 scrot，可先截图后从剪贴板导入"
                    .to_owned()
            }),
        }
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn find_linux_capture_tool() -> Option<&'static str> {
    for tool in ["gnome-screenshot", "xfce4-screenshooter", "scrot"] {
        let ok = std::process::Command::new("which")
            .arg(tool)
            .output()
            .map(|out| out.status.success())
            .unwrap_or(false);
        if ok {
            return Some(tool);
        }
    }
    None
}

/// 窗口临时隐藏守卫：确保截图时不遮挡桌面，且任何路径退出都能恢复灵动岛显现。
struct IslandHideGuard {
    app: AppHandle,
    was_visible: bool,
}

impl IslandHideGuard {
    fn hide(app: &AppHandle) -> Self {
        let was_visible = app
            .get_webview_window(ISLAND_WINDOW_LABEL)
            .map(|win| {
                let visible = win.is_visible().unwrap_or(false);
                if visible {
                    let _ = win.hide();
                }
                visible
            })
            .unwrap_or(false);
        Self {
            app: app.clone(),
            was_visible,
        }
    }
}

impl Drop for IslandHideGuard {
    fn drop(&mut self) {
        if self.was_visible
            && let Some(win) = self.app.get_webview_window(ISLAND_WINDOW_LABEL)
        {
            let _ = win.show();
        }
    }
}

/// Tauri IPC 命令：探测区域截屏能力。
#[tauri::command(async)]
pub fn screen_capture_capability() -> ScreenCaptureCapability {
    detect_capture_capability()
}

/// Tauri IPC 命令：发起区域截屏并暂存为附件。
#[tauri::command(async)]
pub async fn screen_capture_region(app: AppHandle) -> Result<ScreenCaptureResult, String> {
    if CAPTURE_IN_PROGRESS
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(ScreenCaptureResult {
            status: "cancelled".to_owned(),
            attachment: None,
            reason: Some("截屏正在进行中".to_owned()),
            fingerprint: None,
        });
    }
    let _active_guard = CaptureActiveGuard;
    let cap = detect_capture_capability();
    if !cap.supported {
        return Ok(ScreenCaptureResult {
            status: "unsupported".to_owned(),
            attachment: None,
            reason: cap.reason,
            fingerprint: None,
        });
    }
    let _guard = IslandHideGuard::hide(&app);
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
    capture_platform_region().await
}

#[cfg(target_os = "windows")]
fn is_screen_clipping_host_running() -> bool {
    let mut sys = sysinfo::System::new();
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing(),
    );
    sys.processes().values().any(|proc| {
        proc.name()
            .to_string_lossy()
            .eq_ignore_ascii_case("ScreenClippingHost.exe")
    })
}

#[cfg(target_os = "windows")]
async fn capture_platform_region() -> Result<ScreenCaptureResult, String> {
    let before = tokio::task::spawn_blocking(crate::clipboard::current_image_fingerprint)
        .await
        .map_err(|err| format!("读取剪贴板指纹失败：{err}"))?;
    tokio::task::spawn_blocking(|| crate::process::open_system_uri("ms-screenclip:"))
        .await
        .map_err(|err| format!("启动截屏失败：{err}"))??;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    let mut saw_host = false;
    let mut host_exited_grace = false;
    while std::time::Instant::now() < deadline {
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
        let before_ref = before.clone();
        let changed = tokio::task::spawn_blocking(move || {
            crate::clipboard::poll_changed_image(before_ref.as_deref())
        })
        .await
        .map_err(|err| format!("轮询剪贴板图片失败：{err}"))?;
        if let Some((fp, width, height, rgba)) = changed {
            let attachment = tokio::task::spawn_blocking(move || {
                crate::clipboard::stage_image_data("snip.png", width, height, &rgba)
            })
            .await
            .map_err(|err| format!("暂存截屏图片失败：{err}"))??;
            return Ok(ScreenCaptureResult {
                status: "captured".to_owned(),
                attachment: Some(attachment),
                reason: None,
                fingerprint: Some(fp),
            });
        }
        let host_alive = tokio::task::spawn_blocking(is_screen_clipping_host_running)
            .await
            .unwrap_or(false);
        if host_alive {
            saw_host = true;
            host_exited_grace = false;
        } else if saw_host {
            if host_exited_grace {
                break;
            }
            // 给剪贴板写入留出 1 拍缓冲，再确认确实按 Esc 取消。
            host_exited_grace = true;
        }
    }
    Ok(ScreenCaptureResult {
        status: "cancelled".to_owned(),
        attachment: None,
        reason: Some("未检测到新截图，已取消".to_owned()),
        fingerprint: None,
    })
}

#[cfg(target_os = "macos")]
async fn capture_platform_region() -> Result<ScreenCaptureResult, String> {
    tokio::task::spawn_blocking(|| {
        let tmp = std::env::temp_dir().join(format!("axon-snip-{}.png", uuid::Uuid::new_v4()));
        let mut cmd = std::process::Command::new("/usr/sbin/screencapture");
        cmd.args(["-i", "-x"]).arg(&tmp);
        let _ =
            crate::process::run_output(&mut cmd).map_err(|err| format!("启动截屏失败：{err}"))?;
        if !tmp.is_file() {
            return Ok(ScreenCaptureResult {
                status: "cancelled".to_owned(),
                attachment: None,
                reason: Some("已取消截屏".to_owned()),
                fingerprint: None,
            });
        }
        let bytes = std::fs::read(&tmp).map_err(|err| format!("读取截屏失败：{err}"))?;
        let _ = std::fs::remove_file(&tmp);
        if bytes.is_empty() {
            return Ok(ScreenCaptureResult {
                status: "cancelled".to_owned(),
                attachment: None,
                reason: Some("已取消截屏".to_owned()),
                fingerprint: None,
            });
        }
        let attachment = crate::conversation::attachment::stage_bytes("snip.png", &bytes)?;
        Ok(ScreenCaptureResult {
            status: "captured".to_owned(),
            attachment: Some(attachment),
            reason: None,
            fingerprint: None,
        })
    })
    .await
    .map_err(|err| format!("截屏任务失败：{err}"))?
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
async fn capture_platform_region() -> Result<ScreenCaptureResult, String> {
    tokio::task::spawn_blocking(|| {
        let Some(tool) = find_linux_capture_tool() else {
            return Ok(ScreenCaptureResult {
                status: "unsupported".to_owned(),
                attachment: None,
                reason: Some("未检测到可用截屏工具".to_owned()),
                fingerprint: None,
            });
        };
        let tmp = std::env::temp_dir().join(format!("axon-snip-{}.png", uuid::Uuid::new_v4()));
        let mut cmd = std::process::Command::new(tool);
        match tool {
            "gnome-screenshot" => {
                cmd.args(["-a", "-f"]).arg(&tmp);
            }
            "xfce4-screenshooter" => {
                cmd.args(["-r", "-s"]).arg(&tmp);
            }
            _ => {
                cmd.arg("-s").arg(&tmp);
            }
        }
        let _ =
            crate::process::run_output(&mut cmd).map_err(|err| format!("启动截屏失败：{err}"))?;
        if !tmp.is_file() {
            return Ok(ScreenCaptureResult {
                status: "cancelled".to_owned(),
                attachment: None,
                reason: Some("已取消截屏".to_owned()),
                fingerprint: None,
            });
        }
        let bytes = std::fs::read(&tmp).map_err(|err| format!("读取截屏失败：{err}"))?;
        let _ = std::fs::remove_file(&tmp);
        if bytes.is_empty() {
            return Ok(ScreenCaptureResult {
                status: "cancelled".to_owned(),
                attachment: None,
                reason: Some("已取消截屏".to_owned()),
                fingerprint: None,
            });
        }
        let attachment = crate::conversation::attachment::stage_bytes("snip.png", &bytes)?;
        Ok(ScreenCaptureResult {
            status: "captured".to_owned(),
            attachment: Some(attachment),
            reason: None,
            fingerprint: None,
        })
    })
    .await
    .map_err(|err| format!("截屏任务失败：{err}"))?
}

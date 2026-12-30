//! 语音通话期间的跨平台防休眠 / 防息屏协调（桌面端零 `unsafe_code`）。

use std::sync::{Mutex, OnceLock};

#[cfg(target_os = "windows")]
type PowerGuard = yino_webview2_failure::KeepAwakeGuard;

#[cfg(not(target_os = "windows"))]
struct ChildGuard(std::process::Child);

#[cfg(not(target_os = "windows"))]
impl Drop for ChildGuard {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[cfg(not(target_os = "windows"))]
type PowerGuard = ChildGuard;

static GUARD: OnceLock<Mutex<Option<PowerGuard>>> = OnceLock::new();

#[cfg(target_os = "windows")]
fn acquire_platform_guard() -> Option<PowerGuard> {
    Some(yino_webview2_failure::KeepAwakeGuard::acquire())
}

#[cfg(target_os = "macos")]
fn acquire_platform_guard() -> Option<PowerGuard> {
    let pid = std::process::id().to_string();
    std::process::Command::new("/usr/bin/caffeinate")
        .args(["-di", "-w", &pid])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()
        .map(ChildGuard)
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn acquire_platform_guard() -> Option<PowerGuard> {
    std::process::Command::new("systemd-inhibit")
        .args([
            "--what=idle",
            "--who=Yino",
            "--why=Yino Voice Call",
            "--mode=block",
            "sleep",
            "infinity",
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()
        .map(ChildGuard)
}

/// 切换语音通话防休眠 / 防息屏状态（幂等）。
pub fn set_voice_keep_awake(active: bool) {
    let mut slot = GUARD
        .get_or_init(|| Mutex::new(None))
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if active {
        if slot.is_none() {
            *slot = acquire_platform_guard();
        }
    } else {
        *slot = None;
    }
}

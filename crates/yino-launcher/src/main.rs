//! Yino 稳定 CLI launcher：保留控制台子系统以复用当前终端。
//!
//! 桌面快捷方式、自启动与深链应优先指向伴生的无窗启动器 `yino-desktop-launcher`；
//! 若从终端执行 `yino desktop [参数]`，则释放控制台并异步拉起桌面端后立即退出。

#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::{env, io, process::Command};
#[cfg(windows)]
use windows_sys::Win32::System::Console::FreeConsole;
use yino_launcher::{DESKTOP_SUBCOMMAND, resolve_target, spawn_desktop_detached};

fn main() -> io::Result<()> {
    let launcher = env::current_exe()?;
    let mut args = env::args_os().skip(1).collect::<Vec<_>>();
    let desktop = args
        .first()
        .is_some_and(|first| first.to_string_lossy() == DESKTOP_SUBCOMMAND);
    if desktop {
        args.remove(0);
        detach_desktop_console();
        spawn_desktop_detached(&launcher, &args)?;
        return Ok(());
    }
    let executable = resolve_target(&launcher, false)?;
    let daemon_run = is_daemon_run(&args);
    let mut command = Command::new(executable);
    command
        .args(&args)
        .stdin(std::process::Stdio::inherit())
        .stdout(std::process::Stdio::inherit())
        .stderr(std::process::Stdio::inherit());
    configure_child(&mut command, daemon_run);
    let status = command.status()?;
    std::process::exit(status.code().unwrap_or(1));
}

fn is_daemon_run(args: &[std::ffi::OsString]) -> bool {
    args.first().is_some_and(|value| value == "daemon")
        && args.get(1).is_some_and(|value| value == "run")
}

#[cfg(windows)]
fn detach_desktop_console() {
    unsafe {
        let _ = FreeConsole();
    }
}

#[cfg(not(windows))]
fn detach_desktop_console() {}

/// Windows 侧把 daemon 子进程挂到无窗口控制台；其它平台无对应概念，保持空实现。
#[cfg(windows)]
fn configure_child(command: &mut Command, daemon_run: bool) {
    if daemon_run {
        command.creation_flags(yino_launcher::CREATE_NO_WINDOW);
    }
}

#[cfg(not(windows))]
fn configure_child(_command: &mut Command, _daemon_run: bool) {}

#[cfg(test)]
mod tests {
    use super::is_daemon_run;
    use std::ffi::OsString;

    #[test]
    fn hides_only_daemon_run_child() {
        assert!(is_daemon_run(&[
            OsString::from("daemon"),
            OsString::from("run")
        ]));
        assert!(!is_daemon_run(&[OsString::from("desktop")]));
        assert!(!is_daemon_run(&[
            OsString::from("daemon"),
            OsString::from("start")
        ]));
    }
}

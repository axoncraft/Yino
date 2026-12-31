//! Yino 无窗桌面启动器（Windows GUI 子系统）。
//!
//! 桌面快捷方式、开始菜单快捷方式、开机自启动与 `yino://` 深链均指向本入口，
//! 启动期间操作系统不会分配或闪现任何控制台窗体。

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::{env, io};
use yino_launcher::{spawn_desktop_detached, strip_desktop_subcommand};

fn main() -> io::Result<()> {
    let launcher = env::current_exe()?;
    let args = strip_desktop_subcommand(env::args_os().skip(1).collect());
    spawn_desktop_detached(&launcher, &args)
}

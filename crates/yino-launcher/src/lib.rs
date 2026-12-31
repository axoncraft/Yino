//! Yino 稳定启动器共享逻辑：只读取 `current.json`，永不覆盖正在运行的版本文件。
//!
//! 命令行入口（`yino-launcher`）与无窗桌面入口（`yino-desktop-launcher`）共用本库：
//! - 命令行入口保留控制台子系统，复用当前终端输出；
//! - 桌面入口采用 GUI 子系统，Windows 启动阶段不弹出任何控制台窗体。

use serde::Deserialize;
use std::{
    ffi::OsString,
    io,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
};

#[derive(Debug, Deserialize)]
struct CurrentManifest {
    #[serde(rename = "versionId")]
    version_id: String,
}

/// 打开桌面工作台的子命令名。
pub const DESKTOP_SUBCOMMAND: &str = "desktop";

/// Windows 不显示子进程控制台窗体。
#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 若首参数是 `desktop` 子命令则剥离，否则原样返回。
#[must_use]
pub fn strip_desktop_subcommand(mut args: Vec<OsString>) -> Vec<OsString> {
    if args
        .first()
        .is_some_and(|first| first.to_string_lossy() == DESKTOP_SUBCOMMAND)
    {
        args.remove(0);
    }
    args
}

/// 按 `current.json` 解析目标二进制路径。
///
/// # Errors
///
/// 安装根目录无法解析、`current.json` 读取或反序列化失败、`versionId` 非法或目标不存在。
pub fn resolve_target(launcher: &Path, desktop: bool) -> io::Result<PathBuf> {
    let root = launcher
        .parent()
        .and_then(Path::parent)
        .ok_or_else(|| io::Error::other("无法解析 Yino 安装根目录"))?;
    let manifest: CurrentManifest =
        serde_json::from_slice(&std::fs::read(root.join("current.json"))?)
            .map_err(io::Error::other)?;
    if !is_release_id(&manifest.version_id) {
        return Err(io::Error::other("current.json versionId 无效"));
    }
    #[cfg(windows)]
    let binary_name = if desktop {
        "yino-desktop.exe"
    } else {
        "yino.exe"
    };
    #[cfg(not(windows))]
    let binary_name = if desktop { "yino-desktop" } else { "yino" };
    let target = root
        .join("versions")
        .join(manifest.version_id)
        .join(binary_name);
    target
        .is_file()
        .then_some(target)
        .ok_or_else(|| io::Error::other("current.json 指向的 Yino 版本不存在"))
}

/// 校验版本号是否为安全的单段目录名。
#[must_use]
pub fn is_release_id(value: &str) -> bool {
    matches!(
        Path::new(value).components().next(),
        Some(Component::Normal(_))
    ) && Path::new(value).components().count() == 1
        && !value.contains(':')
}

/// 以脱离方式启动桌面端二进制并立即返回，不残留常驻启动器进程。
///
/// # Errors
///
/// 目标二进制解析失败或进程启动失败。
pub fn spawn_desktop_detached(launcher: &Path, args: &[OsString]) -> io::Result<()> {
    let executable = resolve_target(launcher, true)?;
    let mut command = Command::new(executable);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn().map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::{is_release_id, resolve_target, strip_desktop_subcommand};
    use std::ffi::OsString;

    /// 建一份最小安装树：launcher + versions/v1 下的两个二进制 + current.json。
    fn install_tree() -> (yino_test_support::TestTempDir, std::path::PathBuf) {
        let root = yino_test_support::test_temp_dir();
        let launcher = root.path().join("launcher").join("yino-launcher");
        std::fs::create_dir_all(launcher.parent().expect("launcher 父目录"))
            .expect("launcher 目录应创建");
        std::fs::write(root.path().join("current.json"), r#"{"versionId":"v1"}"#)
            .expect("manifest 应写入");
        let version_dir = root.path().join("versions").join("v1");
        std::fs::create_dir_all(&version_dir).expect("版本目录应创建");
        let cli = version_dir.join(if cfg!(windows) { "yino.exe" } else { "yino" });
        let desktop = version_dir.join(if cfg!(windows) {
            "yino-desktop.exe"
        } else {
            "yino-desktop"
        });
        std::fs::write(&cli, b"yino").expect("版本二进制应创建");
        std::fs::write(&desktop, b"yino-desktop").expect("桌面二进制应创建");
        (root, launcher)
    }

    #[test]
    fn resolves_cli_binary_by_default() {
        let (root, launcher) = install_tree();
        let expected = root
            .path()
            .join("versions")
            .join("v1")
            .join(if cfg!(windows) { "yino.exe" } else { "yino" });
        assert_eq!(
            resolve_target(&launcher, false).expect("应解析 CLI"),
            expected
        );
    }

    #[test]
    fn resolves_desktop_binary_for_desktop_entry() {
        let (root, launcher) = install_tree();
        let expected = root
            .path()
            .join("versions")
            .join("v1")
            .join(if cfg!(windows) {
                "yino-desktop.exe"
            } else {
                "yino-desktop"
            });
        assert_eq!(
            resolve_target(&launcher, true).expect("应解析桌面端"),
            expected
        );
    }

    #[test]
    fn rejects_non_normal_release_id() {
        for value in ["", "../v1", "v1/v2", "C:release"] {
            assert!(!is_release_id(value), "{value} 应被拒绝");
        }
    }

    #[test]
    fn strips_leading_desktop_subcommand_only() {
        assert_eq!(
            strip_desktop_subcommand(vec![
                OsString::from("desktop"),
                OsString::from("--minimized")
            ]),
            vec![OsString::from("--minimized")]
        );
        assert_eq!(
            strip_desktop_subcommand(vec![OsString::from("--minimized")]),
            vec![OsString::from("--minimized")]
        );
    }
}

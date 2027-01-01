//! Windows 目录与文件原子改名的瞬态锁退避重试。
//!
//! 预装自检执行 `yino.exe --version` 后，Windows 内核不会随进程退出立即释放可执行映像引用
//! （实测退出后 2.5~4 秒才释放），期间对所在目录树执行 `MoveFile` 会返回 `ERROR_ACCESS_DENIED` (5)；
//! 安全软件实时扫描刚落地的二进制也可能短暂持有无 delete 共享的文件句柄（5 / 32 / 33）。
//! 这类锁在数秒内自行消失，直接报错会把正常的原子提交误判成「目录权限不足」。

use std::fs;
use std::io;
use std::path::Path;
use std::time::Duration;
#[cfg(windows)]
use std::time::Instant;

/// Windows 上等待瞬态目录锁释放的最长窗口（覆盖内核映像释放并留有余量）。
const RENAME_RETRY_WINDOW: Duration = Duration::from_secs(10);

/// 执行 `fs::rename`，在 Windows 遇到瞬态占用时做有界指数退避重试。
pub(super) fn rename_with_retry(from: &Path, to: &Path) -> io::Result<()> {
    rename_with_retry_within(from, to, RENAME_RETRY_WINDOW)
}

fn rename_with_retry_within(from: &Path, to: &Path, max_wait: Duration) -> io::Result<()> {
    #[cfg(not(windows))]
    {
        let _ = max_wait;
        fs::rename(from, to)
    }
    #[cfg(windows)]
    {
        let deadline = Instant::now() + max_wait;
        let mut backoff = Duration::from_millis(100);
        loop {
            match fs::rename(from, to) {
                Ok(()) => return Ok(()),
                Err(error) => {
                    let now = Instant::now();
                    if !is_transient_rename_error(&error) || now >= deadline {
                        return Err(error);
                    }
                    let remaining = deadline.saturating_duration_since(now);
                    std::thread::sleep(backoff.min(remaining));
                    backoff = (backoff * 2).min(Duration::from_millis(1000));
                }
            }
        }
    }
}

#[cfg(windows)]
fn is_transient_rename_error(error: &io::Error) -> bool {
    match error.raw_os_error() {
        // ERROR_ACCESS_DENIED / ERROR_SHARING_VIOLATION / ERROR_LOCK_VIOLATION
        Some(5 | 32 | 33) => true,
        Some(_) => false,
        None => error.kind() == io::ErrorKind::PermissionDenied,
    }
}

#[cfg(test)]
mod tests {
    use super::rename_with_retry_within;
    use std::fs;
    use std::time::Duration;

    #[test]
    fn renames_directory_and_file_normally() {
        let temp = yino_test_support::test_temp_dir();
        let src_dir = temp.path().join("payload");
        fs::create_dir_all(&src_dir).expect("创建源目录");
        fs::write(src_dir.join("a.txt"), b"hello").expect("写入源文件");

        let dst_dir = temp.path().join("staged");
        rename_with_retry_within(&src_dir, &dst_dir, Duration::from_secs(2)).expect("目录改名成功");
        assert!(!src_dir.exists());
        assert_eq!(
            fs::read(dst_dir.join("a.txt")).expect("读取目标文件"),
            b"hello"
        );

        let dst_file = temp.path().join("renamed.txt");
        rename_with_retry_within(&dst_dir.join("a.txt"), &dst_file, Duration::from_secs(2))
            .expect("文件改名成功");
        assert!(dst_file.is_file());
    }

    #[cfg(windows)]
    #[test]
    fn waits_out_transient_directory_lock_then_succeeds() {
        use super::{is_transient_rename_error, rename_with_retry_within};
        use std::os::windows::fs::OpenOptionsExt as _;
        use std::time::Instant;

        let temp = yino_test_support::test_temp_dir();
        let payload = temp.path().join("payload");
        fs::create_dir_all(&payload).expect("创建暂存目录");
        let bin = payload.join("yino.exe");
        fs::write(&bin, b"placeholder-bin").expect("写入占位二进制");
        let target = temp.path().join("staged");

        // 以 share_mode(0) 独占打开（不共享 delete），模拟内核映像或杀软持锁：
        // 此时 Windows 对父目录 rename 必返回 WinError 5，先断言确非假阳性。
        let locked_file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .open(&bin)
            .expect("独占打开文件");
        let direct_err = fs::rename(&payload, &target).expect_err("持锁期间直接 rename 应失败");
        assert!(
            is_transient_rename_error(&direct_err),
            "直接 rename 的错误应是可重试锁错误: {direct_err}"
        );

        let releaser = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(700));
            drop(locked_file);
        });
        let started = Instant::now();
        rename_with_retry_within(&payload, &target, Duration::from_secs(5))
            .expect("锁释放后应通过退避重试自动成功");
        assert!(started.elapsed() >= Duration::from_millis(650));
        releaser.join().expect("释放锁线程正常退出");
        assert!(!payload.exists());
        assert!(target.join("yino.exe").is_file());
    }

    #[cfg(windows)]
    #[test]
    fn returns_lock_error_when_lock_outlives_retry_window() {
        use super::{is_transient_rename_error, rename_with_retry_within};
        use std::os::windows::fs::OpenOptionsExt as _;
        use std::time::Instant;

        let temp = yino_test_support::test_temp_dir();
        let payload = temp.path().join("payload");
        fs::create_dir_all(&payload).expect("创建暂存目录");
        let bin = payload.join("yino.exe");
        fs::write(&bin, b"placeholder-bin").expect("写入占位二进制");
        let target = temp.path().join("staged");

        let _locked_file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .open(&bin)
            .expect("独占打开文件");
        let started = Instant::now();
        let err = rename_with_retry_within(&payload, &target, Duration::from_millis(600))
            .expect_err("锁超过窗口期仍未释放应返回错误");
        assert!(is_transient_rename_error(&err));
        assert!(started.elapsed() >= Duration::from_millis(600));
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(payload.exists() && !target.exists());
    }
}

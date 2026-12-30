use super::*;

#[test]
fn service_definitions_enable_restart_and_escape_paths() {
    let exe = Path::new("/tmp/Yino & Tool/yino");
    let config = Path::new("/tmp/user config.toml");
    let runtime = Path::new("/tmp/runtime");
    let plist = launchd_plist(exe, config, runtime);
    assert!(plist.contains("<key>KeepAlive</key><true/>"));
    assert!(plist.contains("Yino &amp; Tool"));
    let unit_path = "/home/tester/.cargo/bin:/usr/local/bin:/usr/bin";
    let unit = systemd_unit(
        exe,
        config,
        runtime,
        &[("PATH".to_owned(), unit_path.to_owned())],
    );
    assert!(unit.contains("Restart=always"));
    assert!(unit.contains("RestartSec=5"));
    assert!(
        unit.contains(&format!("Environment=\"PATH={unit_path}\"")),
        "用户单元必须固化安装时的 PATH：{unit}"
    );
    assert!(!unit.contains("SHELL="), "未提供 SHELL 时不得写出空值");
    let launcher = Path::new("C:\\Yino & Tool\\yino-launcher.exe");
    let root = Path::new("C:\\Users\\tester\\.yino");
    let config = root.join("config.toml");
    let powershell = Path::new(r"C:\Program Files\PowerShell\7\pwsh.exe");
    let xml = windows_task_xml(
        powershell,
        launcher,
        &config,
        &root.join("data"),
        "S-1-5-21-1-2-3-1001",
    );
    assert_eq!(WINDOWS_TASK_NAME, "YinoDaemon");
    assert!(xml.contains("<LogonTrigger>"));
    assert!(xml.contains("<LogonType>InteractiveToken</LogonType>"));
    assert!(xml.contains("<RunLevel>HighestAvailable</RunLevel>"));
    assert!(xml.contains("<RestartOnFailure>"));
    assert!(xml.contains("<StartWhenAvailable>true</StartWhenAvailable>"));
    assert!(xml.contains(r"<Command>C:\Program Files\PowerShell\7\pwsh.exe</Command>"));
    assert!(xml.contains("-WindowStyle Hidden -EncodedCommand"));
}

#[test]
fn managed_release_service_uses_current_entry() {
    let current = Path::new("/home/tester/.yino/bin/versions/1.2.3-target/yino");
    let expected = if cfg!(windows) {
        Path::new("/home/tester/.yino/bin/launcher/yino-launcher.exe")
    } else {
        Path::new("/home/tester/.yino/bin/launcher/yino-launcher")
    };
    assert_eq!(stable_daemon_executable_from(current), expected);
}

#[test]
fn unmanaged_release_service_keeps_current_executable() {
    let current = Path::new("/usr/local/bin/yino");
    assert_eq!(stable_daemon_executable_from(current), current);
}

#[cfg(unix)]
#[test]
fn process_alive_rejects_zero_and_missing_pid() {
    assert!(!process_alive(0));
    assert!(!process_alive(u32::MAX));
    assert!(process_alive(std::process::id()));
}

#[cfg(windows)]
#[test]
fn process_liveness_rejects_zero_and_missing_pid() {
    assert!(!process_alive(0));
    assert!(!process_alive(u32::MAX));
    assert!(process_alive(std::process::id()));
}

/// 强制结束只允许落在 Yino 进程上：PID 被回收给无关进程时绝不能下手。
#[cfg(windows)]
#[test]
fn forced_stop_guard_accepts_yino_and_rejects_strangers() {
    // 测试二进制自身的映像名含 yino，必须被认定为 Yino 进程。
    assert!(super::windows_definition::process_image_is_yino(
        std::process::id()
    ));
    // 不存在的 PID 必须被拒绝，否则 taskkill /T 会带走无关进程树。
    assert!(!super::windows_definition::process_image_is_yino(u32::MAX));
}

/// 强制结束只允许落在 daemon 本体上：桌面端与 launcher 的映像名同样含 yino。
#[test]
fn forced_stop_image_guard_only_accepts_the_daemon() {
    assert!(super::windows_definition::image_name_is_daemon("yino.exe"));
    assert!(super::windows_definition::image_name_is_daemon("yino"));
    // 带盘符的完整路径只在 Windows 上有分隔符语义；POSIX 上反斜杠是普通字符，
    // 因此这条断言必须按平台门控，否则 Linux 腿会把正常实现判成缺陷。
    #[cfg(windows)]
    assert!(super::windows_definition::image_name_is_daemon(
        r"C:\Users\tester\.yino\bin\versions\0.0.1\yino.exe"
    ));
    assert!(!super::windows_definition::image_name_is_daemon(
        "yino-desktop.exe"
    ));
    assert!(!super::windows_definition::image_name_is_daemon(
        "yino-launcher.exe"
    ));
    assert!(!super::windows_definition::image_name_is_daemon(
        "yino_cli-abc123.exe"
    ));
    assert!(!super::windows_definition::image_name_is_daemon(""));
}

#[test]
fn whoami_output_yields_current_user_sid() {
    let output = "\"test-host\\tester\",\"S-1-5-21-1-2-3-1001\"\r\n";
    assert_eq!(
        parse_windows_user_sid(output).as_deref(),
        Some("S-1-5-21-1-2-3-1001")
    );
    assert_eq!(parse_windows_user_sid("whoami 执行失败"), None);
    assert_eq!(parse_windows_user_sid("\"user\",\"not-a-sid\""), None);
    assert_eq!(parse_windows_user_sid("\"user\",\"S-1-5-21--1001\""), None);
}

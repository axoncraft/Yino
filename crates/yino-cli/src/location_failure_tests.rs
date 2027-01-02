//! 位置采集失败退避与恢复的边界用例。

use std::fs;

use yino_geolocation::{GeoCoordinates, GeoPositionSource, now_unix_ms};

use super::lock_test_serial;
use crate::location_cache::{
    DAEMON_HARD_FAILURE_BACKOFF_MS, DAEMON_SOFT_FAILURE_BACKOFF_MS, DAEMON_WARN_DEDUP_WINDOW_MS,
    DaemonFailureKind, DaemonLocationCache, invalidate_daemon_backoff_and_capability,
    invalidate_daemon_backoff_and_capability_with_reason, is_daemon_in_failure_backoff,
    record_daemon_failure, record_daemon_failure_with_warn, store_daemon_l1,
};

#[test]
fn daemon_failure_backoff_suppresses_repeated_attempts_until_invalidated() {
    let _serial = lock_test_serial();
    let temp = yino_test_support::test_temp_dir();
    let runtime_root = temp.path().join("runtime");
    fs::create_dir_all(&runtime_root).expect("mkdir runtime");

    let now = now_unix_ms();
    let outcome = record_daemon_failure(
        &runtime_root,
        "系统未授予位置权限".to_owned(),
        DaemonFailureKind::Hard,
        now,
    );
    assert_eq!(outcome.backoff_ms, DAEMON_HARD_FAILURE_BACKOFF_MS);
    assert_eq!(outcome.streak, 1);
    assert!(outcome.first_in_streak);
    assert!(is_daemon_in_failure_backoff(&runtime_root, now + 1_000));
    assert!(!is_daemon_in_failure_backoff(
        &runtime_root,
        now + DAEMON_HARD_FAILURE_BACKOFF_MS + 1
    ));

    invalidate_daemon_backoff_and_capability();
    assert!(!is_daemon_in_failure_backoff(&runtime_root, now + 1_000));
}

#[test]
fn consecutive_soft_failures_expand_backoff_and_reset_after_success() {
    let _serial = lock_test_serial();
    let temp = yino_test_support::test_temp_dir();
    let runtime_root = temp.path().join("runtime");
    fs::create_dir_all(&runtime_root).expect("mkdir runtime");
    invalidate_daemon_backoff_and_capability();

    let now = now_unix_ms();
    let first = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now,
    );
    assert_eq!(first.backoff_ms, DAEMON_SOFT_FAILURE_BACKOFF_MS);
    assert_eq!(first.streak, 1);
    assert!(first.first_in_streak);
    assert!(first.should_warn);
    assert!(is_daemon_in_failure_backoff(&runtime_root, now + 1_000));
    assert!(!is_daemon_in_failure_backoff(
        &runtime_root,
        now + DAEMON_SOFT_FAILURE_BACKOFF_MS + 1
    ));

    let second = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + first.backoff_ms,
    );
    assert_eq!(second.backoff_ms, DAEMON_SOFT_FAILURE_BACKOFF_MS * 2);
    assert_eq!(second.streak, 2);
    assert!(!second.first_in_streak);
    assert!(!second.should_warn);

    let third = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + first.backoff_ms + second.backoff_ms,
    );
    assert_eq!(third.backoff_ms, DAEMON_SOFT_FAILURE_BACKOFF_MS * 4);
    assert_eq!(third.streak, 3);

    let fourth = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + first.backoff_ms + second.backoff_ms + third.backoff_ms,
    );
    assert_eq!(fourth.backoff_ms, DAEMON_HARD_FAILURE_BACKOFF_MS);
    assert_eq!(fourth.streak, 4);

    let fifth = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + 1_000_000,
    );
    assert_eq!(fifth.backoff_ms, DAEMON_HARD_FAILURE_BACKOFF_MS);
    assert_eq!(fifth.streak, 5);

    store_daemon_l1(
        &runtime_root,
        DaemonLocationCache {
            coords: GeoCoordinates {
                latitude: 24.48,
                longitude: 118.08,
                accuracy_meters: 20.0,
                source: GeoPositionSource::Wifi,
                captured_at_ms: now,
            },
            address: "福建省厦门市".to_owned(),
            provider: "tencent".to_owned(),
            captured_at_ms: now,
            resolved_at_ms: now,
        },
    );
    assert!(!is_daemon_in_failure_backoff(&runtime_root, now + 1_000));
    let after = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + 2_000_000,
    );
    assert_eq!(after.backoff_ms, DAEMON_SOFT_FAILURE_BACKOFF_MS);
    assert_eq!(after.streak, 1);
    assert!(after.first_in_streak);
    assert!(after.should_warn, "超出 30 分钟去重窗口后应重新 WARN");

    invalidate_daemon_backoff_and_capability();
}

#[test]
fn warn_dedup_window_suppresses_repeated_warns_across_recovery_and_reset() {
    let _serial = lock_test_serial();
    let temp = yino_test_support::test_temp_dir();
    let runtime_root = temp.path().join("runtime");
    fs::create_dir_all(&runtime_root).expect("mkdir runtime");
    invalidate_daemon_backoff_and_capability();

    let now = now_unix_ms();
    let first = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now,
    );
    assert!(first.should_warn, "窗口内首次失败应触发 WARN");

    store_daemon_l1(
        &runtime_root,
        DaemonLocationCache {
            coords: GeoCoordinates {
                latitude: 24.48,
                longitude: 118.08,
                accuracy_meters: 20.0,
                source: GeoPositionSource::Wifi,
                captured_at_ms: now,
            },
            address: "福建省厦门市".to_owned(),
            provider: "tencent".to_owned(),
            captured_at_ms: now,
            resolved_at_ms: now,
        },
    );
    let after_recovery = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + 60_000,
    );
    assert_eq!(after_recovery.streak, 1);
    assert!(after_recovery.first_in_streak);
    assert!(
        !after_recovery.should_warn,
        "恢复后仍在 30 分钟去重窗内不得重复 WARN"
    );

    invalidate_daemon_backoff_and_capability_with_reason("config_changed");
    let after_reset = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + 120_000,
    );
    assert!(
        !after_reset.should_warn,
        "配置重置退避后仍在 30 分钟去重窗内不得重复 WARN"
    );

    let same_streak_after_window = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + DAEMON_WARN_DEDUP_WINDOW_MS + 1,
    );
    assert_eq!(same_streak_after_window.streak, 2);
    assert!(
        !same_streak_after_window.should_warn,
        "同一连击的非首条失败即使超过 30 分钟也不得重复 WARN"
    );

    invalidate_daemon_backoff_and_capability_with_reason("config_changed");
    let after_window = record_daemon_failure(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + DAEMON_WARN_DEDUP_WINDOW_MS + 2,
    );
    assert_eq!(after_window.streak, 1);
    assert!(
        after_window.should_warn,
        "超出 30 分钟去重窗口后的新一轮首条失败应重新允许 WARN"
    );

    invalidate_daemon_backoff_and_capability();
}

#[test]
fn suppressed_expected_filter_failure_does_not_consume_warn_window() {
    let _serial = lock_test_serial();
    let temp = yino_test_support::test_temp_dir();
    let runtime_root = temp.path().join("runtime");
    fs::create_dir_all(&runtime_root).expect("mkdir runtime");
    invalidate_daemon_backoff_and_capability();

    let now = now_unix_ms();
    let filtered = record_daemon_failure_with_warn(
        &runtime_root,
        "IP 定位来源被过滤".to_owned(),
        DaemonFailureKind::Hard,
        now,
        false,
    );
    assert!(!filtered.should_warn, "allow_warn=false 时不得触发 WARN");
    assert_eq!(filtered.streak, 1);

    invalidate_daemon_backoff_and_capability_with_reason("config_changed");
    let real_failure = record_daemon_failure_with_warn(
        &runtime_root,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + 60_000,
        true,
    );
    assert!(
        real_failure.should_warn,
        "先前仅记 DEBUG 的预期过滤不得压制后续真实故障 WARN"
    );

    invalidate_daemon_backoff_and_capability();
}

#[test]
fn switching_runtime_root_resets_warn_dedup_window() {
    let _serial = lock_test_serial();
    let temp = yino_test_support::test_temp_dir();
    let root_a = temp.path().join("runtime-a");
    let root_b = temp.path().join("runtime-b");
    fs::create_dir_all(&root_a).expect("mkdir runtime-a");
    fs::create_dir_all(&root_b).expect("mkdir runtime-b");

    let now = now_unix_ms();
    let first_a = record_daemon_failure(
        &root_a,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now,
    );
    assert!(first_a.should_warn);

    let first_b = record_daemon_failure(
        &root_b,
        "获取本机位置超时".to_owned(),
        DaemonFailureKind::Soft,
        now + 1_000,
    );
    assert!(
        first_b.should_warn,
        "切换 runtime_root 时不得沿用旧目录的 WARN 去重窗"
    );

    invalidate_daemon_backoff_and_capability();
}

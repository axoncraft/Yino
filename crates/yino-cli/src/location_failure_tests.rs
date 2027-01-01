//! 位置采集失败退避与恢复的边界用例。

use std::fs;

use yino_geolocation::{GeoCoordinates, GeoPositionSource, now_unix_ms};

use super::lock_test_serial;
use crate::location_cache::{
    DAEMON_HARD_FAILURE_BACKOFF_MS, DAEMON_SOFT_FAILURE_BACKOFF_MS, DaemonFailureKind,
    DaemonLocationCache, invalidate_daemon_backoff_and_capability, is_daemon_in_failure_backoff,
    record_daemon_failure, store_daemon_l1,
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

    invalidate_daemon_backoff_and_capability();
}

//! 网关侧位置解析：L1 复用、硬件采集、逆地理与连续失败退避。
//!
//! 从 `location_service` 拆出，保持单文件在行数硬限内；只被 `resolve_turn_locations` 调用。

use std::path::Path;

use yino_geolocation::{
    GeocodeProvider, NATIVE_TIMEOUT_DESKTOP_MS, NativeLocationError,
    native::capture_native_location, now_unix_ms, reverse_geocode::GeocodeCredentials,
};

use super::{is_expected_ip_source_filter, resolve_coords_with_l2};
use crate::location_cache::{
    DaemonFailureKind, DaemonLocationCache, is_daemon_in_failure_backoff,
    read_daemon_l1_coords_if_fresh, read_daemon_l1_if_fresh, record_daemon_failure,
    record_daemon_failure_with_warn, reuse_daemon_l1_by_distance, store_daemon_l1,
    try_acquire_daemon_capture,
};

fn daemon_failure_kind(error: &NativeLocationError) -> DaemonFailureKind {
    match error {
        NativeLocationError::PermissionDenied
        | NativeLocationError::Unavailable(_)
        | NativeLocationError::Filtered(_) => DaemonFailureKind::Hard,
        NativeLocationError::Timeout => DaemonFailureKind::Soft,
    }
}

pub(super) fn resolve_daemon_for_turn(
    runtime_root: &Path,
    provider: GeocodeProvider,
    credentials: &GeocodeCredentials,
    allow_live_capture: bool,
) -> Option<String> {
    let now = now_unix_ms();
    if let Some(hit) = read_daemon_l1_if_fresh(runtime_root, provider, now) {
        return Some(hit);
    }
    // 切换服务商时，若 24h 内已有有效硬件坐标，直接按新厂商走 L2/逆地理，免去重采硬件定位。
    if let Some(fresh_coords) = read_daemon_l1_coords_if_fresh(runtime_root, now)
        && let Ok((address, _, resolved_at_ms)) = resolve_coords_with_l2(
            runtime_root,
            provider,
            credentials,
            fresh_coords.latitude,
            fresh_coords.longitude,
            allow_live_capture,
        )
    {
        store_daemon_l1(
            runtime_root,
            DaemonLocationCache {
                coords: fresh_coords,
                address: address.clone(),
                provider: provider.as_str().to_owned(),
                captured_at_ms: fresh_coords.captured_at_ms,
                resolved_at_ms,
            },
        );
        return Some(address);
    }
    if !allow_live_capture || is_daemon_in_failure_backoff(runtime_root, now) {
        return None;
    }
    let _capture_guard = try_acquire_daemon_capture()?;

    // 拿到单飞锁后再复查一次 L1 与退避窗，防止等待期间其他线程已完成刷新。
    if let Some(hit) = read_daemon_l1_if_fresh(runtime_root, provider, now) {
        return Some(hit);
    }
    if is_daemon_in_failure_backoff(runtime_root, now) {
        return None;
    }

    match capture_native_location(NATIVE_TIMEOUT_DESKTOP_MS) {
        Ok(coords) => {
            if let Some(addr) = reuse_daemon_l1_by_distance(runtime_root, provider, coords, now) {
                return Some(addr);
            }
            match resolve_coords_with_l2(
                runtime_root,
                provider,
                credentials,
                coords.latitude,
                coords.longitude,
                true,
            ) {
                Ok((address, _, resolved_at_ms)) => {
                    store_daemon_l1(
                        runtime_root,
                        DaemonLocationCache {
                            coords,
                            address: address.clone(),
                            provider: provider.as_str().to_owned(),
                            captured_at_ms: now,
                            resolved_at_ms,
                        },
                    );
                    Some(address)
                }
                Err(error) => {
                    let outcome = record_daemon_failure(
                        runtime_root,
                        error.to_string(),
                        DaemonFailureKind::Soft,
                        now,
                    );
                    if outcome.should_warn {
                        yino_logger::warning(&format!("daemon_location_geocode_failed: {error}"));
                    } else if outcome.first_in_streak {
                        yino_logger::info(&format!(
                            "daemon_location_geocode_failed: {error}（告警窗口去重，退避 {}ms）",
                            outcome.backoff_ms
                        ));
                    } else {
                        yino_logger::info(&format!(
                            "daemon_location_geocode_failed: {error}（连续失败 {} 次，退避 {}ms）",
                            outcome.streak, outcome.backoff_ms
                        ));
                    }
                    None
                }
            }
        }
        Err(error) => {
            let reason = error.to_string();
            let is_expected_filter = is_expected_ip_source_filter(&error);
            let outcome = record_daemon_failure_with_warn(
                runtime_root,
                reason.clone(),
                daemon_failure_kind(&error),
                now,
                !is_expected_filter,
            );
            if is_expected_filter {
                // Clash TUN 下基于 IP 的定位回落属设计内预期，逐次记 DEBUG 且不消耗 WARN 去重窗。
                yino_logger::debug(&format!(
                    "daemon_location_capture_failed: {reason}（连续失败 {} 次，退避 {}ms）",
                    outcome.streak, outcome.backoff_ms
                ));
            } else if outcome.should_warn {
                yino_logger::warning(&format!("daemon_location_capture_failed: {reason}"));
            } else if outcome.first_in_streak {
                yino_logger::info(&format!(
                    "daemon_location_capture_failed: {reason}（告警窗口去重，退避 {}ms）",
                    outcome.backoff_ms
                ));
            } else {
                yino_logger::info(&format!(
                    "daemon_location_capture_failed: {reason}（连续失败 {} 次，退避 {}ms）",
                    outcome.streak, outcome.backoff_ms
                ));
            }
            None
        }
    }
}

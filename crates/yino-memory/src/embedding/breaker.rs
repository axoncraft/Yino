//! 远端 embedding 短熔断器与失败分类。
//!
//! 远端服务超时或短暂不可用时，若每轮召回都傻等完整 1500ms 超时预算，
//! 会直接拖慢整条对话首字节延迟。连续瞬态失败达到阈值后进入短冷却期，
//! 冷却期内直接零等待降级为关键词检索，到期后仅放行一次半开探测。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// 连续瞬态失败达到该次数后开启熔断。
pub(super) const BREAKER_FAILURE_THRESHOLD: u32 = 3;
/// 熔断开启后的默认冷却时长：30 秒。
pub(super) const BREAKER_COOLDOWN: Duration = Duration::from_secs(30);
/// 熔断表容量上限，避免极端配置漂移时无限增长。
const MAX_BREAKER_KEYS: usize = 64;

#[derive(Debug, Default)]
struct CircuitEntry {
    consecutive_failures: u32,
    open_until: Option<Instant>,
}

/// 进程内按 provider/model 键隔离的轻量短熔断器。
pub(super) struct EmbeddingCircuitBreaker {
    threshold: u32,
    cooldown: Duration,
    entries: Mutex<HashMap<String, CircuitEntry>>,
}

impl EmbeddingCircuitBreaker {
    pub(super) fn new(threshold: u32, cooldown: Duration) -> Self {
        Self {
            threshold: threshold.max(1),
            cooldown,
            entries: Mutex::new(HashMap::new()),
        }
    }

    /// 是否允许发起远端请求；熔断期内返回剩余冷却秒数（向上取整，至少 1s）。
    ///
    /// 冷却期届满后按半开单探测放行，同时把 `open_until` 顺延一个冷却窗口：
    /// 并发请求不会同时涌入远端，且若探测线程异常退出也不会永久卡死在半开状态。
    pub(super) fn allow(&self, key: &str, now: Instant) -> Result<(), u64> {
        let mut entries = self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(entry) = entries.get_mut(key) else {
            return Ok(());
        };
        let Some(open_until) = entry.open_until else {
            return Ok(());
        };
        if now < open_until {
            let remaining = open_until.saturating_duration_since(now);
            let secs = remaining.as_secs() + u64::from(remaining.subsec_nanos() > 0);
            return Err(secs.max(1));
        }
        entry.open_until = Some(now + self.cooldown);
        Ok(())
    }

    /// 远端请求成功：清零失败连击并关闭熔断。
    pub(super) fn record_success(&self, key: &str) {
        let mut entries = self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        entries.remove(key);
    }

    /// 记录一次远端失败；仅瞬态故障（超时/断连/429/5xx/读体异常）计入连击。
    pub(super) fn record_failure(&self, key: &str, error: &str, now: Instant) -> bool {
        if !is_trip_worthy(error) {
            return false;
        }
        let mut entries = self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if !entries.contains_key(key) && entries.len() >= MAX_BREAKER_KEYS {
            entries.clear();
        }
        let entry = entries.entry(key.to_owned()).or_default();
        entry.consecutive_failures = entry.consecutive_failures.saturating_add(1);
        if entry.consecutive_failures >= self.threshold {
            entry.open_until = Some(now + self.cooldown);
            true
        } else {
            false
        }
    }
}

/// 全局查询 embedding 短熔断器单例。
pub(super) fn global_breaker() -> &'static EmbeddingCircuitBreaker {
    static BREAKER: OnceLock<EmbeddingCircuitBreaker> = OnceLock::new();
    BREAKER.get_or_init(|| EmbeddingCircuitBreaker::new(BREAKER_FAILURE_THRESHOLD, BREAKER_COOLDOWN))
}

/// 将 embedding 降级原因归类为稳定短标签（供遥测指标与熔断判定共用）。
#[must_use]
pub fn classify_embedding_failure(reason: &str) -> &'static str {
    let lower = reason.to_ascii_lowercase();
    if lower.contains("circuit open") {
        return "circuit_open";
    }
    if lower.contains("disabled") {
        return "disabled";
    }
    if lower.contains("model missing") || lower.contains("api key env not set") {
        return "config_missing";
    }
    if lower.contains("request plan invalid") {
        return "plan_invalid";
    }
    if lower.contains("response invalid") {
        return "response_invalid";
    }
    if lower.contains("query text is empty") {
        return "empty_query";
    }
    if lower.contains("timed out") || lower.contains("timeout") || lower.contains("deadline") {
        return "timeout";
    }
    let status = extract_http_status_code(&lower);
    if status == Some(429)
        || lower.contains("rate limit")
        || lower.contains("too many requests")
    {
        return "http_429";
    }
    if status.is_some_and(|code| (500..=599).contains(&code)) {
        return "http_5xx";
    }
    if status.is_some_and(|code| (400..=499).contains(&code)) {
        return "http_4xx";
    }
    if lower.contains("read body failed") {
        return "read_body_error";
    }
    if lower.contains("connect")
        || lower.contains("host not found")
        || lower.contains("dns")
        || lower.contains("rustls:")
        || lower.contains("tls")
        || lower.contains("io:")
        || lower.contains("reset")
        || lower.contains("broken pipe")
    {
        return "connect_error";
    }
    "provider_unavailable"
}

/// 从错误文案中严格提取三位 HTTP 状态码（仅匹配显式状态前缀或句首独立词），
/// 避免把 `1500ms`、`port 5000`、`4000 bytes`、`42900` 等数字误判成 HTTP 状态。
fn extract_http_status_code(lower: &str) -> Option<u16> {
    const PREFIXES: &[&str] = &[
        "http status:",
        "http status code",
        "status code:",
        "status code",
        "status:",
        "status=",
        "http/1.1 ",
        "http/1.0 ",
        "http/2 ",
        "http ",
    ];
    for prefix in PREFIXES {
        for (idx, _) in lower.match_indices(prefix) {
            let rest = &lower[idx + prefix.len()..];
            if let Some(code) = parse_leading_http_code(rest.trim_start_matches([' ', '\t', ':', '=']))
            {
                return Some(code);
            }
        }
    }
    parse_leading_http_code(lower.trim_start())
}

fn parse_leading_http_code(text: &str) -> Option<u16> {
    let bytes = text.as_bytes();
    if bytes.len() < 3 || !bytes[..3].iter().all(u8::is_ascii_digit) {
        return None;
    }
    if bytes.get(3).is_some_and(u8::is_ascii_alphanumeric) {
        return None;
    }
    let code = text[..3].parse::<u16>().ok()?;
    (100..=599).contains(&code).then_some(code)
}

pub(super) fn is_trip_worthy(error: &str) -> bool {
    matches!(
        classify_embedding_failure(error),
        "timeout" | "connect_error" | "http_429" | "http_5xx" | "read_body_error"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn breaker_opens_after_threshold_and_recovers_after_half_open_probe() {
        let breaker = EmbeddingCircuitBreaker::new(3, Duration::from_secs(30));
        let key = "provider:model";
        let t0 = Instant::now();

        assert_eq!(breaker.allow(key, t0), Ok(()));
        assert!(!breaker.record_failure(key, "timed out", t0));
        assert!(!breaker.record_failure(key, "timed out", t0));
        assert!(breaker.record_failure(key, "http status code 503", t0));

        // 冷却期内零等待拦截
        assert!(breaker.allow(key, t0 + Duration::from_secs(5)).is_err());

        // 冷却期满放行一次半开探测，同时阻止并发请求同时打穿远端
        let after = t0 + Duration::from_secs(30);
        assert_eq!(breaker.allow(key, after), Ok(()));
        assert!(breaker.allow(key, after + Duration::from_secs(1)).is_err());

        // 探测成功立即恢复
        breaker.record_success(key);
        assert_eq!(breaker.allow(key, after + Duration::from_secs(1)), Ok(()));
    }

    #[test]
    fn breaker_ignores_non_transient_errors() {
        let breaker = EmbeddingCircuitBreaker::new(2, Duration::from_secs(30));
        let key = "provider:model";
        let t0 = Instant::now();

        assert!(!breaker.record_failure(key, "status code 401 unauthorized", t0));
        assert!(!breaker.record_failure(key, "embedding response invalid", t0));
        assert_eq!(breaker.allow(key, t0), Ok(()));
    }

    #[test]
    fn classify_matches_http_status_strictly_without_numeric_false_positives() {
        assert_eq!(classify_embedding_failure("http status: 503"), "http_5xx");
        assert_eq!(classify_embedding_failure("http status: 429"), "http_429");
        assert_eq!(classify_embedding_failure("http status: 401"), "http_4xx");
        assert_eq!(
            classify_embedding_failure("http status code 502: bad gateway"),
            "http_5xx"
        );
        assert_eq!(
            classify_embedding_failure("status code 404 not found"),
            "http_4xx"
        );
        assert_eq!(
            classify_embedding_failure("503 service unavailable"),
            "http_5xx"
        );
        assert_eq!(
            classify_embedding_failure("HTTP/1.1 500 Internal Server Error"),
            "http_5xx"
        );
        assert_eq!(
            classify_embedding_failure("retry status: unknown, http status: 504"),
            "http_5xx"
        );
        assert_eq!(
            classify_embedding_failure("host not found"),
            "connect_error"
        );
        assert_eq!(
            classify_embedding_failure("connection failed"),
            "connect_error"
        );
        assert_eq!(
            classify_embedding_failure("rustls: handshake eof"),
            "connect_error"
        );

        for non_http in [
            "embedding request failed after 1500ms",
            "dial port 5000 failed",
            "http://127.0.0.1:5000/v1/embeddings",
            "500ms elapsed",
            "4000 bytes truncated",
            "exceeded 42900 tokens",
            "status: 5000",
        ] {
            assert_eq!(
                classify_embedding_failure(non_http),
                "provider_unavailable",
                "不应把非 HTTP 状态数字误判为 HTTP 错误：{non_http}"
            );
        }
    }
}

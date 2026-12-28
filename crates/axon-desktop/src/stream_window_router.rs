//! 桌面端多窗口会话流订阅租约路由。
//!
//! 桌面端同时存在主窗口（`main`）与独立灵动岛浮窗（`companion-island`）。
//! 本模块按 `window.label()` 维护每条 `subscribe_id` 的订阅引用计数与会话元数据：
//! - `StreamBatcher` 仅向实际持有该 `subscribe_id` 租约的窗口定向 `emit_to`；
//! - 单个窗口退订时只摘除自身租约，仅当计数归零才取消底层 WebSocket 连接；
//! - 窗口销毁（如关闭灵动岛）时批量释放该窗口全部租约，避免误杀主窗口订阅；
//! - 未登记租约的 `subscribe_id` 默认回落至 `main`，兼容 `--serve` 与旧路径。

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};

use axon_client_core::conversation::StreamEventBatch;

/// 订阅关联的会话元数据，用于后台轮次收口时准确归属通知标题与目标会话。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubscriptionSessionMeta {
    /// 真实会话标识。
    pub session_id: String,
    /// 会话展示标题（可为空串，空时由通知侧回落）。
    pub title: String,
}

#[derive(Default)]
struct RouterState {
    /// `subscribe_id` -> 持有租约的窗口标签集合。
    leases: HashMap<String, HashSet<String>>,
    /// `subscribe_id` -> 会话元数据。
    meta: HashMap<String, SubscriptionSessionMeta>,
}

/// 进程级多窗口订阅租约路由器。
#[derive(Default)]
pub struct StreamWindowRouter {
    state: Mutex<RouterState>,
}

impl StreamWindowRouter {
    /// 构造一个新的路由器实例。
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// 进程内唯一共享实例。
    #[must_use]
    pub fn shared() -> &'static Arc<Self> {
        static SHARED: OnceLock<Arc<StreamWindowRouter>> = OnceLock::new();
        SHARED.get_or_init(|| Arc::new(Self::new()))
    }

    /// 为指定窗口登记一条订阅租约，并在提供非空元数据时更新归属信息。
    pub fn acquire_lease(
        &self,
        window_label: &str,
        subscribe_id: &str,
        meta: Option<SubscriptionSessionMeta>,
    ) {
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard
            .leases
            .entry(subscribe_id.to_owned())
            .or_default()
            .insert(window_label.to_owned());
        if let Some(entry) = meta
            && !entry.session_id.trim().is_empty()
        {
            guard.meta.insert(
                subscribe_id.to_owned(),
                SubscriptionSessionMeta {
                    session_id: entry.session_id.trim().to_owned(),
                    title: entry.title.trim().to_owned(),
                },
            );
        }
    }

    /// 释放指定窗口对某条订阅的租约；仅当已无任何窗口持有时返回 `true`（可安全关闭底层连接）。
    pub fn release_lease(&self, window_label: &str, subscribe_id: &str) -> bool {
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some(owners) = guard.leases.get_mut(subscribe_id) else {
            // 未登记租约的订阅视为直接由调用方控制，允许退订。
            guard.meta.remove(subscribe_id);
            return true;
        };
        owners.remove(window_label);
        if owners.is_empty() {
            guard.leases.remove(subscribe_id);
            guard.meta.remove(subscribe_id);
            return true;
        }
        false
    }

    /// 批量释放指定窗口持有的全部租约，返回计数归零需关闭底层连接的 `subscribe_id` 清单。
    pub fn release_all_for_window(&self, window_label: &str) -> Vec<String> {
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut empty_ids = Vec::new();
        let keys: Vec<String> = guard.leases.keys().cloned().collect();
        for key in keys {
            if let Some(owners) = guard.leases.get_mut(&key) {
                owners.remove(window_label);
                if owners.is_empty() {
                    empty_ids.push(key);
                }
            }
        }
        for id in &empty_ids {
            guard.leases.remove(id);
            guard.meta.remove(id);
        }
        empty_ids
    }

    /// 读取某条订阅关联的会话元数据。
    #[must_use]
    pub fn session_meta(&self, subscribe_id: &str) -> Option<SubscriptionSessionMeta> {
        let guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.meta.get(subscribe_id).cloned()
    }

    /// 按租约把一个事件批次拆分到各目标窗口，严格保留批内原始帧顺序。
    ///
    /// 若某条 `subscribe_id` 尚未登记任何窗口租约，默认路由至 `default_window`（通常是 `"main"`）。
    #[must_use]
    pub fn partition_batch(
        &self,
        batch: StreamEventBatch,
        default_window: &str,
    ) -> Vec<(String, StreamEventBatch)> {
        let guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut order: Vec<String> = Vec::new();
        let mut buckets: HashMap<String, Vec<axon_client_core::conversation::wire::StreamEvent>> =
            HashMap::new();

        for event in batch.batch {
            let sid = event.subscribe_id();
            match guard.leases.get(sid) {
                Some(owners) if !owners.is_empty() => {
                    let mut iter = owners.iter();
                    if let Some(first) = iter.next() {
                        for label in iter {
                            if !buckets.contains_key(label) {
                                order.push(label.clone());
                            }
                            buckets
                                .entry(label.clone())
                                .or_default()
                                .push(event.clone());
                        }
                        if !buckets.contains_key(first) {
                            order.push(first.clone());
                        }
                        buckets.entry(first.clone()).or_default().push(event);
                    }
                }
                _ => {
                    if !buckets.contains_key(default_window) {
                        order.push(default_window.to_owned());
                    }
                    buckets
                        .entry(default_window.to_owned())
                        .or_default()
                        .push(event);
                }
            }
        }

        order
            .into_iter()
            .filter_map(|label| {
                buckets
                    .remove(&label)
                    .map(|events| (label, StreamEventBatch::new(events)))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axon_client_core::conversation::wire::StreamEvent;

    fn frame(sub_id: &str, seq: &str) -> StreamEvent {
        StreamEvent::Frame {
            subscribe_id: sub_id.to_owned(),
            event_type: "wire_event".to_owned(),
            payload_json: seq.to_owned(),
            cursor: None,
            replay: false,
        }
    }

    #[test]
    fn shared_subscription_closes_only_after_last_window_releases() {
        let router = StreamWindowRouter::new();
        router.acquire_lease(
            "main",
            "interaction:1",
            Some(SubscriptionSessionMeta {
                session_id: "s1".to_owned(),
                title: "主会话".to_owned(),
            }),
        );
        router.acquire_lease("companion-island", "interaction:1", None);

        assert!(!router.release_lease("companion-island", "interaction:1"));
        assert_eq!(
            router.session_meta("interaction:1").map(|m| m.session_id),
            Some("s1".to_owned())
        );

        assert!(router.release_lease("main", "interaction:1"));
        assert!(router.session_meta("interaction:1").is_none());
    }

    #[test]
    fn partition_batch_routes_per_window_and_falls_back_to_default() {
        let router = StreamWindowRouter::new();
        router.acquire_lease("main", "interaction:a", None);
        router.acquire_lease("companion-island", "interaction:a", None);
        router.acquire_lease("companion-island", "interaction:b", None);

        let batch = StreamEventBatch::new(vec![
            frame("interaction:a", "1"),
            frame("interaction:b", "2"),
            frame("interaction:unknown", "3"),
            frame("interaction:a", "4"),
        ]);
        let routed: HashMap<String, Vec<String>> = router
            .partition_batch(batch, "main")
            .into_iter()
            .map(|(label, b)| {
                let seqs = b
                    .batch
                    .into_iter()
                    .map(|e| match e {
                        StreamEvent::Frame { payload_json, .. } => payload_json,
                        _ => String::new(),
                    })
                    .collect();
                (label, seqs)
            })
            .collect();

        assert_eq!(
            routed.get("main"),
            Some(&vec!["1".into(), "3".into(), "4".into()])
        );
        assert_eq!(
            routed.get("companion-island"),
            Some(&vec!["1".into(), "2".into(), "4".into()])
        );
    }

    #[test]
    fn release_all_for_window_only_returns_orphaned_subscriptions() {
        let router = StreamWindowRouter::new();
        router.acquire_lease("main", "interaction:shared", None);
        router.acquire_lease("companion-island", "interaction:shared", None);
        router.acquire_lease("companion-island", "interaction:island-only", None);

        let closed = router.release_all_for_window("companion-island");
        assert_eq!(closed, vec!["interaction:island-only".to_owned()]);
    }
}

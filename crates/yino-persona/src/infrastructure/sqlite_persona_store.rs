//! `persona.sqlite3`：人格状态、转移日志与习得风格的持久化。
//!
//! 首次建库与 v1 到 v2 原地迁移在跨进程迁移锁内串行完成（DDL 与数据升级在 IMMEDIATE 事务内，
//! 迁移前先备份 `.v1.bak`），已就绪 v2 库走无锁快速路径，未知 schema 身份快速失败。

use std::{fmt, path::Path, time::Duration};

use rusqlite::{Connection, OptionalExtension as _, TransactionBehavior, params};

use crate::{
    constants::{SETTLEMENT_RETRY_LIMIT, TRANSITION_RETENTION},
    domain::{
        persona_event::PersonaEvent,
        persona_state::PersonaState,
        scene_frame::Audience,
        state_machine::{PersonaError, transition},
    },
};

#[path = "sqlite_persona_codec.rs"]
mod sqlite_persona_codec;
use sqlite_persona_codec::{
    RawStateRow, decode_state, event_now_ms, prune_transitions, to_i64, verify_schema_identity,
};
#[path = "sqlite_persona_migrate.rs"]
mod sqlite_persona_migrate;
#[path = "sqlite_persona_read.rs"]
mod sqlite_persona_read;
#[path = "sqlite_persona_style.rs"]
mod sqlite_persona_style;
#[path = "sqlite_persona_touch.rs"]
mod sqlite_persona_touch;

/// 人格库 schema 身份。
pub const PERSONA_SCHEMA_IDENTITY: &str = "yino-persona-v2";

/// 人格库错误。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PersonaStoreError {
    /// schema 身份不符，需要手工升级或重建。
    SchemaMismatch {
        /// 库中记录的标识。
        found: String,
    },
    /// 目录或数据库不可用。
    Storage(String),
    /// 并发冲突在重试上限内未消解。
    Conflict {
        /// 尝试次数。
        attempts: u32,
    },
    /// 状态机拒绝该事件。
    Domain(PersonaError),
}

impl fmt::Display for PersonaStoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SchemaMismatch { found } if found == "yino-persona-v1" => write!(
                formatter,
                "人格库仍为 v1 未升级（需要 {PERSONA_SCHEMA_IDENTITY}），请通过写路径打开自动迁移"
            ),
            Self::SchemaMismatch { found } => write!(
                formatter,
                "人格库 schema 身份不符（{found}），需要 {PERSONA_SCHEMA_IDENTITY}"
            ),
            Self::Storage(detail) => write!(formatter, "人格库不可用：{detail}"),
            Self::Conflict { attempts } => {
                write!(formatter, "人格库并发冲突：{attempts} 次尝试后仍失败")
            }
            Self::Domain(error) => write!(formatter, "{error}"),
        }
    }
}

impl std::error::Error for PersonaStoreError {}

impl From<rusqlite::Error> for PersonaStoreError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Storage(error.to_string())
    }
}

/// 一次结算的落地结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SettlementOutcome {
    /// 已写入并返回新状态。
    Applied {
        /// 结算后的状态。
        state: PersonaState,
        /// 本次变化原因。
        cause: String,
    },
    /// 该幂等键此前已生效，本次不重复写入。
    AlreadyApplied,
    /// 状态未变化（群聊只读），未写入。
    Unchanged,
}

/// 一条人格转移记录（只读视图）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransitionRecord {
    /// 转移后的版本。
    pub revision: u64,
    /// 变化原因。
    pub cause: String,
    /// 发生时刻，Unix 毫秒。
    pub occurred_at_ms: u64,
}

/// 一条已发布的习得风格。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StyleEntry {
    /// 风格条目标识。
    pub style_id: String,
    /// 风格正文。
    pub text: String,
    /// 发布时间，Unix 毫秒。
    pub published_at_ms: Option<u64>,
    /// 风格大类。
    pub category: String,
    /// 风格作用域。
    pub scope: String,
}

/// 各状态习得风格条数统计。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct StyleStatusCounts {
    /// 已发布条数。
    pub published: u64,
    /// 待发布条数。
    pub pending: u64,
    /// 已退役条数。
    pub retired: u64,
}

/// 已发布习得风格集合。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PublishedStyle {
    /// 发布版本。
    pub revision: u64,
    /// 已发布条目。
    pub entries: Vec<StyleEntry>,
}

/// 一条习得风格的只读视图。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StyleListing {
    /// 条目标识。
    pub style_id: String,
    /// 条目正文。
    pub text: String,
    /// 状态：pending / published / retired。
    pub status: String,
    /// 发布时间。
    pub published_at_ms: Option<u64>,
}

/// 人格库默认路径：`<yino root>/data/persona/persona.sqlite3`。
#[must_use]
pub fn persona_store_path(yino_root: &Path) -> std::path::PathBuf {
    yino_root
        .join("data")
        .join("persona")
        .join("persona.sqlite3")
}
/// 人格库句柄。
pub struct PersonaStore {
    connection: Connection,
}

impl fmt::Debug for PersonaStore {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PersonaStore")
            .finish_non_exhaustive()
    }
}

impl PersonaStore {
    /// 打开或创建人格库。
    ///
    /// # Errors
    ///
    /// 目录不可建、数据库不可打开、迁移锁等待超时、schema 身份不符或 DDL 失败时返回
    /// [`PersonaStoreError`]。
    pub fn open(path: &Path) -> Result<Self, PersonaStoreError> {
        Self::open_with_busy_timeout(path, crate::constants::PERSONA_WRITE_BUSY_TIMEOUT_MS)
    }

    /// 以指定 `busy_timeout_ms` 打开或创建人格库（供首字敏感路径缩短写锁等待）。
    ///
    /// # Errors
    ///
    /// 目录不可建、数据库不可打开、迁移锁等待超时、schema 身份不符或 DDL 失败时返回
    /// [`PersonaStoreError`]。
    pub fn open_with_busy_timeout(
        path: &Path,
        busy_timeout_ms: u64,
    ) -> Result<Self, PersonaStoreError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| PersonaStoreError::Storage(error.to_string()))?;
        }
        let mut connection = Connection::open(path)?;
        connection.busy_timeout(Duration::from_millis(busy_timeout_ms))?;
        sqlite_persona_migrate::ensure_schema_v2(&mut connection, path)?;
        Ok(Self { connection })
    }

    /// 结算一个事件：读取状态、执行状态机、幂等写入。
    ///
    /// # Errors
    ///
    /// 状态机拒绝事件、存储不可用，或并发冲突超过重试上限时返回
    /// [`PersonaStoreError`]。
    pub fn settle(
        &mut self,
        owner_id: &str,
        event: &PersonaEvent,
        audience: Audience,
        idempotency_key: &str,
    ) -> Result<SettlementOutcome, PersonaStoreError> {
        if matches!(event, PersonaEvent::TurnSettled(_)) && audience.is_group() {
            return Ok(SettlementOutcome::Unchanged);
        }
        if self.is_applied(idempotency_key)? {
            return Ok(SettlementOutcome::AlreadyApplied);
        }
        for attempt in 0..SETTLEMENT_RETRY_LIMIT {
            let result = self.settle_in_immediate_tx(owner_id, event, audience, idempotency_key);
            match result {
                Ok(outcome) => return Ok(outcome),
                Err(err)
                    if is_transient_sqlite_busy(&err) && attempt + 1 < SETTLEMENT_RETRY_LIMIT =>
                {
                    continue;
                }
                Err(err) => return Err(err),
            }
        }
        Err(PersonaStoreError::Conflict {
            attempts: SETTLEMENT_RETRY_LIMIT,
        })
    }

    fn settle_in_immediate_tx(
        &mut self,
        owner_id: &str,
        event: &PersonaEvent,
        audience: Audience,
        idempotency_key: &str,
    ) -> Result<SettlementOutcome, PersonaStoreError> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let already: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM persona_transitions WHERE idempotency_key = ?1)",
            params![idempotency_key],
            |row| row.get(0),
        )?;
        if already {
            transaction.commit()?;
            return Ok(SettlementOutcome::AlreadyApplied);
        }
        let now_ms = event_now_ms(event);
        let base = sqlite_persona_read::load_state_from_conn(&transaction, owner_id)?
            .unwrap_or_else(|| PersonaState::baseline(now_ms));
        let transition = transition(&base, event, audience).map_err(PersonaStoreError::Domain)?;
        if !transition.changed {
            transaction.commit()?;
            return Ok(SettlementOutcome::Unchanged);
        }
        let next = &transition.state;
        let event_json = serde_json::to_string(event)
            .map_err(|error| PersonaStoreError::Storage(error.to_string()))?;
        transaction.execute(
            "INSERT INTO persona_state (
                owner_id, revision, warmth_offset, familiarity, user_affect,
                fatigue_level, mood_p, mood_a, mood_d, emotion_p, emotion_a, emotion_d,
                failure_streak, drift_guard, last_cause, updated_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
             ON CONFLICT(owner_id) DO UPDATE SET
                revision = excluded.revision,
                warmth_offset = excluded.warmth_offset,
                familiarity = excluded.familiarity,
                user_affect = excluded.user_affect,
                fatigue_level = excluded.fatigue_level,
                mood_p = excluded.mood_p,
                mood_a = excluded.mood_a,
                mood_d = excluded.mood_d,
                emotion_p = excluded.emotion_p,
                emotion_a = excluded.emotion_a,
                emotion_d = excluded.emotion_d,
                failure_streak = excluded.failure_streak,
                drift_guard = excluded.drift_guard,
                last_cause = excluded.last_cause,
                updated_at_ms = excluded.updated_at_ms",
            params![
                owner_id,
                to_i64(next.revision)?,
                i64::from(next.warmth_offset),
                i64::from(next.familiarity),
                next.user_affect.as_token(),
                next.fatigue_level.as_token(),
                i64::from(next.mood_p),
                i64::from(next.mood_a),
                i64::from(next.mood_d),
                i64::from(next.emotion_p),
                i64::from(next.emotion_a),
                i64::from(next.emotion_d),
                i64::from(next.failure_streak),
                next.drift_guard,
                next.last_cause,
                to_i64(next.updated_at_ms)?,
            ],
        )?;
        let inserted = transaction.execute(
            "INSERT INTO persona_transitions (
                transition_id, owner_id, from_revision, to_revision,
                event_json, cause, idempotency_key, occurred_at_ms
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(idempotency_key) DO NOTHING",
            params![
                format!("{owner_id}:{idempotency_key}"),
                owner_id,
                to_i64(base.revision)?,
                to_i64(next.revision)?,
                event_json,
                &transition.cause,
                idempotency_key,
                to_i64(next.updated_at_ms)?,
            ],
        )?;
        if inserted == 0 {
            transaction.rollback()?;
            return Ok(SettlementOutcome::AlreadyApplied);
        }
        prune_transitions(&transaction, owner_id, TRANSITION_RETENTION)?;
        transaction.commit()?;
        Ok(SettlementOutcome::Applied {
            state: transition.state,
            cause: transition.cause,
        })
    }

    /// 读取某 owner 最近的转移日志条数，用于保留策略核验。
    ///
    /// # Errors
    ///
    /// 查询失败时返回 [`PersonaStoreError`]。
    pub fn transition_count(&self, owner_id: &str) -> Result<u64, PersonaStoreError> {
        let count: i64 = self.connection.query_row(
            "SELECT COUNT(*) FROM persona_transitions WHERE owner_id = ?1",
            params![owner_id],
            |row| row.get(0),
        )?;
        Ok(u64::try_from(count).unwrap_or(0))
    }

    /// 测试专用：插入一条合成的转移记录，用于验证保留裁剪。
    #[cfg(test)]
    pub(crate) fn insert_synthetic_transition(
        &mut self,
        owner_id: &str,
        key: &str,
        occurred_at_ms: u64,
    ) -> Result<(), PersonaStoreError> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        transaction.execute(
            "INSERT INTO persona_transitions (
                transition_id, owner_id, from_revision, to_revision,
                event_json, cause, idempotency_key, occurred_at_ms
             ) VALUES (?1, ?2, 0, 0, '{}', 'synthetic', ?3, ?4)",
            params![
                format!("{owner_id}:{key}"),
                owner_id,
                key,
                to_i64(occurred_at_ms)?,
            ],
        )?;
        transaction.commit()?;
        Ok(())
    }

    /// 测试专用：按给定上限裁剪转移日志，并返回剩余条数。
    #[cfg(test)]
    pub(crate) fn prune_for_test(
        &mut self,
        owner_id: &str,
        limit: u32,
    ) -> Result<u64, PersonaStoreError> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        prune_transitions(&transaction, owner_id, limit)?;
        transaction.commit()?;
        self.transition_count(owner_id)
    }

    fn is_applied(&self, idempotency_key: &str) -> Result<bool, PersonaStoreError> {
        let exists: bool = self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM persona_transitions WHERE idempotency_key = ?1)",
            params![idempotency_key],
            |row| row.get(0),
        )?;
        Ok(exists)
    }

    /// 读取最近的转移记录，按时间倒序。
    ///
    /// # Errors
    ///
    /// 查询失败时返回 [`PersonaStoreError`]。
    pub fn recent_transitions(
        &self,
        owner_id: &str,
        limit: u32,
    ) -> Result<Vec<TransitionRecord>, PersonaStoreError> {
        let mut statement = self.connection.prepare(
            "SELECT to_revision, cause, occurred_at_ms FROM persona_transitions
             WHERE owner_id = ?1 ORDER BY occurred_at_ms DESC, transition_id DESC LIMIT ?2",
        )?;
        let rows = statement.query_map(params![owner_id, i64::from(limit)], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?;
        let mut records = Vec::new();
        for row in rows {
            let (revision, cause, occurred_at_ms) = row?;
            records.push(TransitionRecord {
                revision: u64::try_from(revision).unwrap_or(0),
                cause,
                occurred_at_ms: u64::try_from(occurred_at_ms).unwrap_or(0),
            });
        }
        Ok(records)
    }

    /// 读取已发布的习得风格与发布版本。
    ///
    /// # Errors
    ///
    /// 查询失败时返回 [`PersonaStoreError`]。
    pub fn published_style(&self, owner_id: &str) -> Result<PublishedStyle, PersonaStoreError> {
        let mut statement = self.connection.prepare(
            "SELECT style_id, text, published_at_ms, category, scope FROM persona_learned_style
             WHERE owner_id = ?1 AND status = 'published'
             ORDER BY category ASC, scope ASC, style_id ASC LIMIT ?2",
        )?;
        let limit = i64::try_from(crate::constants::MAX_PUBLISHED_STYLE).unwrap_or(16);
        let rows = statement.query_map(params![owner_id, limit], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<i64>>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
            ))
        })?;
        let mut entries = Vec::new();
        for row in rows {
            let (style_id, text, published_at_ms, category, scope) = row?;
            entries.push(StyleEntry {
                style_id,
                text,
                published_at_ms: published_at_ms.and_then(|value| u64::try_from(value).ok()),
                category,
                scope,
            });
        }
        let publication: Option<i64> = self
            .connection
            .query_row(
                "SELECT revision FROM persona_style_publication WHERE owner_id = ?1",
                params![owner_id],
                |row| row.get(0),
            )
            .optional()?;
        Ok(PublishedStyle {
            revision: publication.map_or(0, |value| u64::try_from(value).unwrap_or(0)),
            entries,
        })
    }
}

fn is_transient_sqlite_busy(error: &PersonaStoreError) -> bool {
    matches!(
        error,
        PersonaStoreError::Storage(detail)
            if detail.contains("database is locked") || detail.contains("database is busy")
    )
}

#[cfg(test)]
#[path = "sqlite_persona_store_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "sqlite_persona_v2_tests.rs"]
mod v2_tests;

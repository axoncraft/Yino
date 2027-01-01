//! Schema v2 建表、v1 到 v2 的无损原地备份迁移与存量风格归类去重。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use rusqlite::Transaction;

use super::sqlite_persona_codec::ensure_wal;
use super::*;
use crate::constants::{
    MAX_PUBLISHED_PER_SCENE_SLOT, STYLE_HIT_CONFIDENCE_STEP_BP, STYLE_INITIAL_CONFIDENCE_BP,
};
use crate::domain::style_slot::{StyleSlot, classify_style, is_same_style_semantic};

/// v1 库 schema 身份。
pub(super) const V1_SCHEMA_IDENTITY: &str = "yino-persona-v1";

const V2_SCHEMA_DDL: &str = "
    CREATE TABLE IF NOT EXISTS persona_schema_identity (identity TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE IF NOT EXISTS persona_state (
        owner_id TEXT PRIMARY KEY NOT NULL,
        revision INTEGER NOT NULL,
        warmth_offset INTEGER NOT NULL,
        familiarity INTEGER NOT NULL,
        user_affect TEXT NOT NULL,
        fatigue_level TEXT NOT NULL DEFAULT 'normal',
        mood_p INTEGER NOT NULL DEFAULT 0,
        mood_a INTEGER NOT NULL DEFAULT 0,
        mood_d INTEGER NOT NULL DEFAULT 0,
        emotion_p INTEGER NOT NULL DEFAULT 0,
        emotion_a INTEGER NOT NULL DEFAULT 0,
        emotion_d INTEGER NOT NULL DEFAULT 0,
        failure_streak INTEGER NOT NULL,
        drift_guard TEXT,
        last_cause TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS persona_transitions (
        transition_id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        from_revision INTEGER NOT NULL,
        to_revision INTEGER NOT NULL,
        event_json TEXT NOT NULL,
        cause TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        occurred_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS persona_transitions_owner_time
        ON persona_transitions(owner_id, occurred_at_ms DESC);
    CREATE TABLE IF NOT EXISTS persona_learned_style (
        style_id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        text TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'format'
            CHECK (category IN ('format','tone','delivery','workflow','boundary')),
        scope TEXT NOT NULL DEFAULT 'global',
        polarity TEXT NOT NULL DEFAULT 'prefer'
            CHECK (polarity IN ('prefer','avoid')),
        confidence_bp INTEGER NOT NULL DEFAULT 6000,
        hit_count INTEGER NOT NULL DEFAULT 1,
        last_hit_ms INTEGER NOT NULL DEFAULT 0,
        retired_reason TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending','published','retired')),
        created_at_ms INTEGER NOT NULL,
        published_at_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS persona_learned_style_owner_status
        ON persona_learned_style(owner_id, status, created_at_ms DESC);
    CREATE TABLE IF NOT EXISTS persona_style_publication (
        owner_id TEXT PRIMARY KEY NOT NULL,
        revision INTEGER NOT NULL,
        published_at_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS persona_memory_touch (
        owner_id TEXT NOT NULL,
        card_uri TEXT NOT NULL,
        last_touched_ms INTEGER NOT NULL,
        touch_count INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (owner_id, card_uri)
    );
";

const SLOT_INDEX_DDL: &str = "
    CREATE INDEX IF NOT EXISTS persona_learned_style_owner_slot
        ON persona_learned_style(owner_id, category, scope, status);
";

const TOUCH_INDEX_DDL: &str = "
    CREATE INDEX IF NOT EXISTS persona_memory_touch_owner_time
        ON persona_memory_touch(owner_id, last_touched_ms DESC);
";

/// 写路径打开时的建表与版本收口：已就绪 v2 库走无锁快速路径，
/// 建库、补索引与 v1 迁移在跨进程迁移锁内串行完成，迁移前备份 `.v1.bak`。
pub(super) fn ensure_schema_v2(
    connection: &mut Connection,
    db_path: &Path,
) -> Result<(), PersonaStoreError> {
    if is_ready_v2(connection)? {
        let journal_mode: String =
            connection.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
        if journal_mode.eq_ignore_ascii_case("wal") {
            return Ok(());
        }
    }

    with_migration_lock(db_path, || {
        ensure_wal(connection)?;
        if is_ready_v2(connection)? {
            return Ok(());
        }
        let identity_table_exists: bool = connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='persona_schema_identity')",
            [],
            |row| row.get(0),
        )?;
        if identity_table_exists {
            let identity: String = connection.query_row(
                "SELECT identity FROM persona_schema_identity LIMIT 1",
                [],
                |row| row.get(0),
            )?;
            match identity.as_str() {
                PERSONA_SCHEMA_IDENTITY => {
                    let transaction =
                        connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
                    transaction.pragma_update(None, "user_version", 2)?;
                    transaction.execute_batch(TOUCH_INDEX_DDL)?;
                    transaction.commit()?;
                    Ok(())
                }
                V1_SCHEMA_IDENTITY => migrate_v1_to_v2(connection, db_path),
                _ => Err(PersonaStoreError::SchemaMismatch { found: identity }),
            }
        } else {
            let tables: i64 = connection.query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
                [],
                |row| row.get(0),
            )?;
            if tables > 0 {
                return Err(PersonaStoreError::SchemaMismatch {
                    found: "未知库".to_owned(),
                });
            }
            let transaction =
                connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
            transaction.execute_batch(V2_SCHEMA_DDL)?;
            transaction.execute_batch(SLOT_INDEX_DDL)?;
            transaction.execute_batch(TOUCH_INDEX_DDL)?;
            transaction.execute(
                "INSERT OR IGNORE INTO persona_schema_identity(identity) VALUES(?1)",
                params![PERSONA_SCHEMA_IDENTITY],
            )?;
            transaction.pragma_update(None, "user_version", 2)?;
            transaction.commit()?;
            Ok(())
        }
    })
}

/// 只读判断 v2 身份、`user_version` 与轻触冷却索引是否均已就绪。
fn is_ready_v2(connection: &Connection) -> Result<bool, PersonaStoreError> {
    let identity_table_exists: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='persona_schema_identity')",
        [],
        |row| row.get(0),
    )?;
    if !identity_table_exists {
        return Ok(false);
    }
    let identity: String = connection.query_row(
        "SELECT identity FROM persona_schema_identity LIMIT 1",
        [],
        |row| row.get(0),
    )?;
    if identity != PERSONA_SCHEMA_IDENTITY {
        return Ok(false);
    }
    let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version != 2 {
        return Ok(false);
    }
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='index' AND name='persona_memory_touch_owner_time')",
            [],
            |row| row.get(0),
        )
        .map_err(Into::into)
}

/// 以 `<库路径>.migrate.lock` 上的 IMMEDIATE 写事务作为跨进程互斥锁串行执行 `action`。
///
/// 并发打开者在 SQLite busy handler 上按 `PERSONA_MIGRATE_LOCK_TIMEOUT_MS` 排队等待，
/// 避免并发 `wal_checkpoint`、切 WAL 与 `VACUUM INTO` 争抢内部排他锁而绕过 busy handler 报锁冲突。
/// `action` 返回错误时锁事务随 drop 回滚释放，不遗留持锁状态。
fn with_migration_lock<T>(
    db_path: &Path,
    action: impl FnOnce() -> Result<T, PersonaStoreError>,
) -> Result<T, PersonaStoreError> {
    let mut lock_os = db_path.as_os_str().to_os_string();
    lock_os.push(".migrate.lock");
    let lock_path = PathBuf::from(lock_os);
    let mut lock_conn = Connection::open(&lock_path)?;
    lock_conn.busy_timeout(Duration::from_millis(
        crate::constants::PERSONA_MIGRATE_LOCK_TIMEOUT_MS,
    ))?;
    let guard = lock_conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    match action() {
        Ok(value) => {
            guard.commit()?;
            Ok(value)
        }
        Err(error) => Err(error),
    }
}

fn backup_v1_before_migration(
    connection: &Connection,
    db_path: &Path,
) -> Result<PathBuf, PersonaStoreError> {
    static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let mut backup_os = db_path.as_os_str().to_os_string();
    backup_os.push(".v1.bak");
    let backup_path = PathBuf::from(backup_os);
    if backup_path.exists() {
        return Ok(backup_path);
    }
    // 先写入进程内唯一临时文件再硬链接发布：避免并发进程同时 VACUUM INTO 同一路径撞车，
    // 也避免中途失败留下半截 .v1.bak 被后续重试误判为已完成备份。
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let mut tmp_os = db_path.as_os_str().to_os_string();
    tmp_os.push(format!(".v1.bak.tmp-{}-{seq}", std::process::id()));
    let tmp_path = PathBuf::from(tmp_os);
    let _ = std::fs::remove_file(&tmp_path);
    let _: i64 = connection.query_row("PRAGMA wal_checkpoint(FULL)", [], |row| row.get(0))?;
    let target = tmp_path.to_string_lossy().replace('\'', "''");
    if let Err(error) = connection.execute(&format!("VACUUM INTO '{target}'"), []) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(error.into());
    }
    let link_result = std::fs::hard_link(&tmp_path, &backup_path);
    let _ = std::fs::remove_file(&tmp_path);
    match link_result {
        Ok(()) => Ok(backup_path),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(backup_path),
        Err(error) => Err(PersonaStoreError::Storage(format!(
            "发布 v1 迁移备份失败：{error}"
        ))),
    }
}

fn migrate_v1_to_v2(connection: &mut Connection, db_path: &Path) -> Result<(), PersonaStoreError> {
    // 备份必须在事务外完成（SQLite VACUUM INTO 不允许嵌在事务里），且先于任何 DDL。
    backup_v1_before_migration(connection, db_path)?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // 抢到写事务后复查身份：并发进程可能已完成迁移，避免在 v2 库上重复跑存量去重与额度收敛。
    let current_identity: String = transaction.query_row(
        "SELECT identity FROM persona_schema_identity LIMIT 1",
        [],
        |row| row.get(0),
    )?;
    if current_identity != V1_SCHEMA_IDENTITY {
        transaction.commit()?;
        return Ok(());
    }
    transaction.execute_batch(V2_SCHEMA_DDL)?;
    ensure_v2_columns(&transaction)?;
    transaction.execute_batch(SLOT_INDEX_DDL)?;
    transaction.execute_batch(TOUCH_INDEX_DDL)?;
    dedup_existing_styles(&transaction)?;
    transaction.execute(
        "UPDATE persona_schema_identity SET identity = ?1 WHERE identity = ?2",
        params![PERSONA_SCHEMA_IDENTITY, V1_SCHEMA_IDENTITY],
    )?;
    transaction.pragma_update(None, "user_version", 2)?;
    transaction.commit()?;
    Ok(())
}

fn ensure_v2_columns(tx: &Transaction<'_>) -> Result<(), PersonaStoreError> {
    let state_additions = [
        ("fatigue_level", "TEXT NOT NULL DEFAULT 'normal'"),
        ("mood_p", "INTEGER NOT NULL DEFAULT 0"),
        ("mood_a", "INTEGER NOT NULL DEFAULT 0"),
        ("mood_d", "INTEGER NOT NULL DEFAULT 0"),
        ("emotion_p", "INTEGER NOT NULL DEFAULT 0"),
        ("emotion_a", "INTEGER NOT NULL DEFAULT 0"),
        ("emotion_d", "INTEGER NOT NULL DEFAULT 0"),
    ];
    for (column, decl) in state_additions {
        ensure_column(tx, "persona_state", column, decl)?;
    }
    let style_additions = [
        ("category", "TEXT NOT NULL DEFAULT 'format'"),
        ("scope", "TEXT NOT NULL DEFAULT 'global'"),
        ("polarity", "TEXT NOT NULL DEFAULT 'prefer'"),
        ("confidence_bp", "INTEGER NOT NULL DEFAULT 6000"),
        ("hit_count", "INTEGER NOT NULL DEFAULT 1"),
        ("last_hit_ms", "INTEGER NOT NULL DEFAULT 0"),
        ("retired_reason", "TEXT"),
    ];
    for (column, decl) in style_additions {
        ensure_column(tx, "persona_learned_style", column, decl)?;
    }
    Ok(())
}

fn ensure_column(
    tx: &Transaction<'_>,
    table: &str,
    column: &str,
    decl: &str,
) -> Result<(), PersonaStoreError> {
    let mut statement = tx.prepare(&format!("PRAGMA table_info({table})"))?;
    let columns = statement
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    if !columns.iter().any(|name| name == column) {
        tx.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {column} {decl}"),
            [],
        )?;
    }
    Ok(())
}

struct MigrationStyleRow {
    style_id: String,
    text: String,
    status: String,
    confidence_bp: i64,
    hit_count: i64,
    created_at_ms: i64,
    last_hit_ms: i64,
}

struct Keeper {
    style_id: String,
    slot: StyleSlot,
    text: String,
    status: String,
    confidence_bp: i64,
    hit_count: i64,
    last_hit_ms: i64,
}

/// 迁移时对存量 `pending` / `published` 风格做确定性归类、相似合并与 `scene:*` 配额收敛。
fn dedup_existing_styles(tx: &Transaction<'_>) -> Result<(), PersonaStoreError> {
    let mut statement = tx.prepare(
        "SELECT style_id, owner_id, text, status, confidence_bp, hit_count, created_at_ms, last_hit_ms
         FROM persona_learned_style WHERE status IN ('pending','published')",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, i64>(4)?,
            row.get::<_, i64>(5)?,
            row.get::<_, i64>(6)?,
            row.get::<_, i64>(7)?,
        ))
    })?;
    let mut by_owner: std::collections::BTreeMap<String, Vec<MigrationStyleRow>> =
        std::collections::BTreeMap::new();
    for row in rows {
        let (
            style_id,
            owner_id,
            text,
            status,
            confidence_bp,
            hit_count,
            created_at_ms,
            last_hit_ms,
        ) = row?;
        by_owner
            .entry(owner_id)
            .or_default()
            .push(MigrationStyleRow {
                style_id,
                text,
                status,
                confidence_bp,
                hit_count,
                created_at_ms,
                last_hit_ms,
            });
    }
    drop(statement);

    for (_, mut rows) in by_owner {
        rows.sort_by(|a, b| {
            let ap = u8::from(a.status == "published");
            let bp = u8::from(b.status == "published");
            bp.cmp(&ap)
                .then_with(|| b.text.chars().count().cmp(&a.text.chars().count()))
                .then_with(|| b.created_at_ms.cmp(&a.created_at_ms))
                .then_with(|| b.style_id.cmp(&a.style_id))
        });
        let mut keepers: Vec<Keeper> = Vec::new();
        for row in rows {
            let slot = classify_style(&row.text, None);
            let row_hits = row.hit_count.max(1);
            let row_conf = row.confidence_bp.clamp(0, 10_000);
            let row_last_hit = if row.last_hit_ms > 0 {
                row.last_hit_ms
            } else {
                row.created_at_ms
            };
            let mut merged = false;
            for keeper in &mut keepers {
                if keeper.slot.category == slot.category
                    && keeper.slot.scope == slot.scope
                    && keeper.slot.polarity == slot.polarity
                    && is_same_style_semantic(&keeper.text, &row.text)
                {
                    keeper.confidence_bp = (keeper.confidence_bp.max(row_conf)
                        + i64::from(STYLE_HIT_CONFIDENCE_STEP_BP.min(1_500)))
                    .min(10_000);
                    keeper.hit_count = (keeper.hit_count + row_hits).min(i64::from(u32::MAX));
                    keeper.last_hit_ms = keeper.last_hit_ms.max(row_last_hit);
                    if row.status == "published" {
                        keeper.status = row.status.clone();
                    }
                    tx.execute(
                        "UPDATE persona_learned_style
                         SET status = 'retired', retired_reason = 'dedup_v2',
                             category = ?1, scope = ?2, polarity = ?3
                         WHERE style_id = ?4",
                        params![
                            slot.category.as_token(),
                            slot.scope,
                            slot.polarity.as_token(),
                            row.style_id,
                        ],
                    )?;
                    merged = true;
                    break;
                }
            }
            if !merged {
                let style_id = row.style_id;
                let status = row.status;
                keepers.push(Keeper {
                    style_id,
                    slot,
                    text: row.text,
                    status,
                    confidence_bp: row_conf.max(i64::from(STYLE_INITIAL_CONFIDENCE_BP)),
                    hit_count: row_hits,
                    last_hit_ms: row_last_hit,
                });
            }
        }

        // 同一 owner 的 scene:* 槽位最多保留 2 条非退役条目，超出按命中分退役。
        let mut scene_groups: std::collections::BTreeMap<String, Vec<usize>> =
            std::collections::BTreeMap::new();
        for (index, keeper) in keepers.iter().enumerate() {
            if keeper.slot.is_scene() {
                scene_groups
                    .entry(keeper.slot.scope.clone())
                    .or_default()
                    .push(index);
            }
        }
        let mut quota_retired: Vec<bool> = vec![false; keepers.len()];
        for (_, mut indices) in scene_groups {
            if indices.len() <= MAX_PUBLISHED_PER_SCENE_SLOT {
                continue;
            }
            indices.sort_by(|&a, &b| {
                let ka = &keepers[a];
                let kb = &keepers[b];
                kb.confidence_bp
                    .cmp(&ka.confidence_bp)
                    .then_with(|| kb.last_hit_ms.cmp(&ka.last_hit_ms))
                    .then_with(|| kb.text.len().cmp(&ka.text.len()))
            });
            for &index in indices.iter().skip(MAX_PUBLISHED_PER_SCENE_SLOT) {
                quota_retired[index] = true;
            }
        }

        for (index, keeper) in keepers.iter().enumerate() {
            if quota_retired[index] {
                tx.execute(
                    "UPDATE persona_learned_style
                     SET status = 'retired', retired_reason = 'dedup_v2',
                         category = ?1, scope = ?2, polarity = ?3
                     WHERE style_id = ?4",
                    params![
                        keeper.slot.category.as_token(),
                        keeper.slot.scope,
                        keeper.slot.polarity.as_token(),
                        keeper.style_id,
                    ],
                )?;
            } else {
                tx.execute(
                    "UPDATE persona_learned_style
                     SET status = ?1, category = ?2, scope = ?3, polarity = ?4,
                         confidence_bp = ?5, hit_count = ?6, last_hit_ms = ?7,
                         published_at_ms = CASE WHEN ?1 = 'published'
                             THEN COALESCE(published_at_ms, ?8) ELSE published_at_ms END
                     WHERE style_id = ?9",
                    params![
                        keeper.status,
                        keeper.slot.category.as_token(),
                        keeper.slot.scope,
                        keeper.slot.polarity.as_token(),
                        keeper.confidence_bp,
                        keeper.hit_count,
                        keeper.last_hit_ms,
                        keeper.last_hit_ms,
                        keeper.style_id,
                    ],
                )?;
            }
        }
    }
    Ok(())
}

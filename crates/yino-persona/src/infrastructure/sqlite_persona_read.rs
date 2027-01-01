//! 人格库的只读打开与状态查询面：轮前装配只走这些只读路径。

use super::*;

impl PersonaStore {
    /// 只读打开已存在的人格库：只校验 schema 身份，不建库、不开写事务。
    ///
    /// 轮前装配走这条路径，避免在首字关键路径上获取写锁。busy 等待被压到
    /// [`crate::constants::PERSONA_READ_BUSY_TIMEOUT_MS`]，让「库被锁」最多只耗这一小段，
    /// 而不是拖满结算路径的 2 秒。
    ///
    /// # Errors
    ///
    /// 库不存在、schema 身份不符或打开失败时返回 [`PersonaStoreError`]。
    pub fn open_read_only(path: &Path) -> Result<Self, PersonaStoreError> {
        if !path.exists() {
            return Err(PersonaStoreError::Storage("人格库不存在".to_owned()));
        }
        let connection = Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        connection.busy_timeout(Duration::from_millis(
            crate::constants::PERSONA_READ_BUSY_TIMEOUT_MS,
        ))?;
        verify_schema_identity(&connection)?;
        Ok(Self { connection })
    }

    /// 读取当前连接看到的数据版本号（SQLite `PRAGMA data_version`）。
    ///
    /// 其它连接提交写入后，同一连接再次读到的值会变化；调用方可在查询前读取它，
    /// 作为复用连接上的缓存失效键。版本号是连接本地属性，缓存必须按连接分别持有。
    ///
    /// # Errors
    ///
    /// 读取 PRAGMA 失败时返回 [`PersonaStoreError`]。
    pub fn data_version(&self) -> Result<i64, PersonaStoreError> {
        let version = self
            .connection
            .query_row("PRAGMA data_version", [], |row| row.get(0))?;
        Ok(version)
    }

    /// 读取 owner 的状态；不存在时返回 `None`（不得伪造基线）。
    ///
    /// # Errors
    ///
    /// 查询或解码失败时返回 [`PersonaStoreError`]。
    pub fn load_state(&self, owner_id: &str) -> Result<Option<PersonaState>, PersonaStoreError> {
        load_state_from_conn(&self.connection, owner_id)
    }

    /// 主键单点读取已发布习得风格的发布版本号；缺行返回 `0`。
    ///
    /// # Errors
    ///
    /// 查询失败时返回 [`PersonaStoreError`]。
    pub fn published_style_revision(&self, owner_id: &str) -> Result<u64, PersonaStoreError> {
        let revision: Option<i64> = self
            .connection
            .query_row(
                "SELECT revision FROM persona_style_publication WHERE owner_id = ?1",
                params![owner_id],
                |row| row.get(0),
            )
            .optional()?;
        Ok(revision.map_or(0, |value| u64::try_from(value).unwrap_or(0)))
    }
}

pub(super) fn load_state_from_conn(
    connection: &Connection,
    owner_id: &str,
) -> Result<Option<PersonaState>, PersonaStoreError> {
    let raw = connection
        .query_row(
            "SELECT revision, warmth_offset, familiarity, user_affect, failure_streak,
                    drift_guard, last_cause, updated_at_ms, fatigue_level,
                    mood_p, mood_a, mood_d, emotion_p, emotion_a, emotion_d
             FROM persona_state WHERE owner_id = ?1",
            params![owner_id],
            |row| {
                Ok(RawStateRow {
                    revision: row.get(0)?,
                    warmth_offset: row.get(1)?,
                    familiarity: row.get(2)?,
                    affect: row.get(3)?,
                    failure_streak: row.get(4)?,
                    drift_guard: row.get(5)?,
                    cause: row.get(6)?,
                    updated: row.get(7)?,
                    fatigue: row.get(8)?,
                    mood_p: row.get(9)?,
                    mood_a: row.get(10)?,
                    mood_d: row.get(11)?,
                    emotion_p: row.get(12)?,
                    emotion_a: row.get(13)?,
                    emotion_d: row.get(14)?,
                })
            },
        )
        .optional()?;
    let Some(raw) = raw else {
        return Ok(None);
    };
    Ok(Some(decode_state(raw)?))
}

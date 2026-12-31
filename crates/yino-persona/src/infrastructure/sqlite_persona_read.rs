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
        let connection = Connection::open(path)?;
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
        let raw = self
            .connection
            .query_row(
                "SELECT revision, warmth_offset, familiarity, user_affect, failure_streak,
                        drift_guard, last_cause, updated_at_ms, fatigue_level
                 FROM persona_state WHERE owner_id = ?1",
                params![owner_id],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, i64>(4)?,
                        row.get::<_, Option<String>>(5)?,
                        row.get::<_, String>(6)?,
                        row.get::<_, i64>(7)?,
                        row.get::<_, String>(8)?,
                    ))
                },
            )
            .optional()?;
        let Some(raw) = raw else {
            return Ok(None);
        };
        Ok(Some(decode_state(raw)?))
    }
}

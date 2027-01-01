//! 共同记忆轻触的冷却记录：独立小表，不污染核心状态行。

use super::*;

impl PersonaStore {
    /// 查询自 `since_ms` 起被轻触过的卡片 URI 列表（供只读路径一次查完做冷却排除）。
    ///
    /// # Errors
    ///
    /// 查询失败时返回 [`PersonaStoreError`]。
    pub fn recent_memory_touches(
        &self,
        owner_id: &str,
        since_ms: u64,
    ) -> Result<Vec<String>, PersonaStoreError> {
        let mut statement = self.connection.prepare(
            "SELECT card_uri FROM persona_memory_touch
             WHERE owner_id = ?1 AND last_touched_ms >= ?2
             ORDER BY last_touched_ms DESC, card_uri ASC",
        )?;
        let rows = statement.query_map(params![owner_id, to_i64(since_ms)?], |row| {
            row.get::<_, String>(0)
        })?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// 原子抢占一次轻触冷却配额：仅在冷却期外未轻触过该卡时刷新记录并返回 `true`。
    ///
    /// 单条带 `WHERE` 条件的 UPSERT 由 SQLite 写事务保证跨进程原子互斥；`MAX` 防止乱序提交的旧时间戳回退冷却起点。
    ///
    /// # Errors
    ///
    /// 写入失败或忙等待超时时返回 [`PersonaStoreError`]。
    pub fn claim_memory_touch(
        &mut self,
        owner_id: &str,
        card_uri: &str,
        now_ms: u64,
        cooldown_ms: u64,
    ) -> Result<bool, PersonaStoreError> {
        let cutoff = to_i64(now_ms.saturating_sub(cooldown_ms))?;
        let changed = self.connection.execute(
            "INSERT INTO persona_memory_touch (owner_id, card_uri, last_touched_ms, touch_count)
             VALUES (?1, ?2, ?3, 1)
             ON CONFLICT(owner_id, card_uri) DO UPDATE SET
                last_touched_ms = MAX(persona_memory_touch.last_touched_ms, excluded.last_touched_ms),
                touch_count = persona_memory_touch.touch_count + 1
             WHERE persona_memory_touch.last_touched_ms <= ?4",
            params![owner_id, card_uri, to_i64(now_ms)?, cutoff],
        )?;
        Ok(changed > 0)
    }
}

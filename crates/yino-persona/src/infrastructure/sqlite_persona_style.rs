//! 人格库的习得风格生命周期：槽位去重写入、限频发布与置信度时间衰减淘汰。

use std::collections::BTreeMap;

use crate::constants::{
    MAX_PUBLISHED_PER_SCENE_SLOT, MAX_PUBLISHED_STYLE, STYLE_HIT_CONFIDENCE_STEP_BP,
    STYLE_INITIAL_CONFIDENCE_BP, STYLE_PUBLISH_INTERVAL_MS, STYLE_SCORE_HALF_LIFE_MS,
};
use crate::domain::pad::decay_bp;
use crate::domain::style_slot::{StyleMeta, classify_style, is_same_style_semantic};

use super::*;

impl PersonaStore {
    /// 写入一条待发布的习得风格（自动归类槽位并在同槽位内做语义去重合并）。
    ///
    /// 返回 `Ok(true)` 表示新插入一条 `pending` 行；`Ok(false)` 表示正文非法、或已合并到既有
    /// 未退役条目（事务内累加 `hit_count`、刷新 `last_hit_ms`、提升 `confidence_bp`，不新增行）。
    ///
    /// # Errors
    ///
    /// 存储不可用时返回 [`PersonaStoreError`]。
    pub fn add_pending_style(
        &mut self,
        owner_id: &str,
        text: &str,
        evidence_ref: &str,
        now_ms: u64,
    ) -> Result<bool, PersonaStoreError> {
        self.add_pending_style_with_slot(owner_id, text, evidence_ref, None, now_ms)
    }

    /// 带可选 `styleMeta` 提示的待发布风格写入，语义同 [`Self::add_pending_style`]。
    ///
    /// # Errors
    ///
    /// 存储不可用时返回 [`PersonaStoreError`]。
    pub fn add_pending_style_with_slot(
        &mut self,
        owner_id: &str,
        text: &str,
        evidence_ref: &str,
        slot_hint: Option<&StyleMeta>,
        now_ms: u64,
    ) -> Result<bool, PersonaStoreError> {
        let text = text.trim();
        if text.is_empty() || text.chars().count() > crate::constants::MAX_LEARNED_STYLE_CHARS {
            return Ok(false);
        }
        let slot = classify_style(text, slot_hint);
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let candidates = {
            let mut statement = transaction.prepare(
                "SELECT style_id, text, confidence_bp, hit_count
                 FROM persona_learned_style
                 WHERE owner_id = ?1 AND category = ?2 AND scope = ?3 AND polarity = ?4
                       AND status != 'retired'
                 ORDER BY CASE WHEN status = 'published' THEN 0 ELSE 1 END,
                          created_at_ms DESC, style_id DESC",
            )?;
            let rows = statement.query_map(
                params![
                    owner_id,
                    slot.category.as_token(),
                    slot.scope,
                    slot.polarity.as_token(),
                ],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, i64>(3)?,
                    ))
                },
            )?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        if let Some((style_id, _, confidence_bp, hit_count)) = candidates
            .into_iter()
            .find(|(_, existing_text, _, _)| is_same_style_semantic(existing_text, text))
        {
            let next_confidence = (confidence_bp.clamp(0, 10_000)
                + i64::from(STYLE_HIT_CONFIDENCE_STEP_BP))
            .min(10_000);
            let next_hits = hit_count.saturating_add(1).min(i64::from(u32::MAX));
            transaction.execute(
                "UPDATE persona_learned_style
                 SET confidence_bp = ?1, hit_count = ?2, last_hit_ms = ?3
                 WHERE style_id = ?4",
                params![next_confidence, next_hits, to_i64(now_ms)?, style_id],
            )?;
            transaction.commit()?;
            return Ok(false);
        }

        let style_id = style_id_for(owner_id, text, now_ms);
        transaction.execute(
            "INSERT INTO persona_learned_style (
                style_id, owner_id, text, evidence_ref, category, scope, polarity,
                confidence_bp, hit_count, last_hit_ms, retired_reason, status,
                created_at_ms, published_at_ms
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, NULL, 'pending', ?9, NULL
             )",
            params![
                style_id,
                owner_id,
                text,
                evidence_ref,
                slot.category.as_token(),
                slot.scope,
                slot.polarity.as_token(),
                i64::from(STYLE_INITIAL_CONFIDENCE_BP),
                to_i64(now_ms)?,
            ],
        )?;
        transaction.commit()?;
        Ok(true)
    }

    /// 按限频发布待生效的习得风格，并按场景配额与置信度时间衰减分淘汰。
    ///
    /// 距上次发布不足 [`STYLE_PUBLISH_INTERVAL_MS`] 或无待发布条目时返回 `Ok(None)`。
    /// 发布后在同一事务内：先对每个 `scene:*` 槽位保留前 [`MAX_PUBLISHED_PER_SCENE_SLOT`] 条，
    /// 再按 `effective_score = confidence_bp * decay(now - last_hit_ms, 30d)` 收敛至
    /// [`MAX_PUBLISHED_STYLE`] 条。
    ///
    /// # Errors
    ///
    /// 存储不可用时返回 [`PersonaStoreError`]。
    pub fn publish_style_if_due(
        &mut self,
        owner_id: &str,
        now_ms: u64,
    ) -> Result<Option<u64>, PersonaStoreError> {
        // 只读快路径：未到发布间隔或无 pending 条目时不获取写锁。
        let pre_last_published: Option<i64> = self
            .connection
            .query_row(
                "SELECT published_at_ms FROM persona_style_publication WHERE owner_id = ?1",
                params![owner_id],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(last) = pre_last_published {
            let elapsed = now_ms.saturating_sub(u64::try_from(last).unwrap_or(0));
            if elapsed < STYLE_PUBLISH_INTERVAL_MS {
                return Ok(None);
            }
        }
        let has_pending: bool = self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM persona_learned_style WHERE owner_id = ?1 AND status = 'pending')",
            params![owner_id],
            |row| row.get(0),
        )?;
        if !has_pending {
            return Ok(None);
        }

        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let last_published: Option<i64> = transaction
            .query_row(
                "SELECT published_at_ms FROM persona_style_publication WHERE owner_id = ?1",
                params![owner_id],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(last) = last_published {
            let elapsed = now_ms.saturating_sub(u64::try_from(last).unwrap_or(0));
            if elapsed < STYLE_PUBLISH_INTERVAL_MS {
                transaction.rollback()?;
                return Ok(None);
            }
        }
        let pending = transaction.execute(
            "UPDATE persona_learned_style SET status = 'published', published_at_ms = ?2
             WHERE owner_id = ?1 AND status = 'pending'",
            params![owner_id, to_i64(now_ms)?],
        )?;
        if pending == 0 {
            transaction.rollback()?;
            return Ok(None);
        }

        struct PublishedRow {
            style_id: String,
            scope: String,
            score: u64,
            recency_ms: i64,
        }
        let published: Vec<PublishedRow> = {
            let mut statement = transaction.prepare(
                "SELECT style_id, scope, confidence_bp, last_hit_ms, published_at_ms, created_at_ms
                 FROM persona_learned_style
                 WHERE owner_id = ?1 AND status = 'published'",
            )?;
            let rows = statement.query_map(params![owner_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, i64>(5)?,
                ))
            })?;
            let mut out = Vec::new();
            for row in rows {
                let (style_id, scope, confidence_bp, last_hit_ms, published_at_ms, created_at_ms) =
                    row?;
                let recency_ms = if last_hit_ms > 0 {
                    last_hit_ms
                } else {
                    published_at_ms.unwrap_or(created_at_ms)
                };
                let elapsed = now_ms.saturating_sub(u64::try_from(recency_ms).unwrap_or(0));
                let factor = u64::from(decay_bp(elapsed, STYLE_SCORE_HALF_LIFE_MS));
                let confidence = u64::try_from(confidence_bp.clamp(0, 10_000)).unwrap_or(0);
                out.push(PublishedRow {
                    style_id,
                    scope,
                    score: confidence.saturating_mul(factor),
                    recency_ms,
                });
            }
            out
        };
        let sort_rank = |indices: &mut [usize]| {
            indices.sort_by(|&a, &b| {
                published[b]
                    .score
                    .cmp(&published[a].score)
                    .then_with(|| published[b].recency_ms.cmp(&published[a].recency_ms))
                    .then_with(|| published[a].style_id.cmp(&published[b].style_id))
            });
        };

        let mut retire: Vec<(&str, &str)> = Vec::new();
        let mut already_retired = vec![false; published.len()];
        let mut scene_groups: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        for (index, row) in published.iter().enumerate() {
            if row.scope.starts_with("scene:") {
                scene_groups
                    .entry(row.scope.clone())
                    .or_default()
                    .push(index);
            }
        }
        for (_, mut indices) in scene_groups {
            sort_rank(&mut indices);
            for &index in indices.iter().skip(MAX_PUBLISHED_PER_SCENE_SLOT) {
                already_retired[index] = true;
                retire.push((published[index].style_id.as_str(), "scene_quota"));
            }
        }

        let mut remaining: Vec<usize> = (0..published.len())
            .filter(|index| !already_retired[*index])
            .collect();
        sort_rank(&mut remaining);
        for &index in remaining.iter().skip(MAX_PUBLISHED_STYLE) {
            retire.push((published[index].style_id.as_str(), "eviction"));
        }
        for (style_id, reason) in retire {
            transaction.execute(
                "UPDATE persona_learned_style SET status = 'retired', retired_reason = ?2
                 WHERE owner_id = ?3 AND style_id = ?1 AND status = 'published'",
                params![style_id, reason, owner_id],
            )?;
        }

        let revision: i64 = transaction
            .query_row(
                "SELECT revision FROM persona_style_publication WHERE owner_id = ?1",
                params![owner_id],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0)
            + 1;
        transaction.execute(
            "INSERT INTO persona_style_publication (owner_id, revision, published_at_ms)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(owner_id) DO UPDATE SET
                revision = excluded.revision,
                published_at_ms = excluded.published_at_ms",
            params![owner_id, revision, to_i64(now_ms)?],
        )?;
        transaction.commit()?;
        Ok(Some(u64::try_from(revision).unwrap_or(0)))
    }

    /// 统计某 owner 各状态习得风格条数。
    ///
    /// # Errors
    ///
    /// 查询失败时返回 [`PersonaStoreError`]。
    pub fn style_status_counts(
        &self,
        owner_id: &str,
    ) -> Result<StyleStatusCounts, PersonaStoreError> {
        let mut statement = self.connection.prepare(
            "SELECT status, COUNT(*) FROM persona_learned_style
             WHERE owner_id = ?1 GROUP BY status",
        )?;
        let rows = statement.query_map(params![owner_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })?;
        let mut counts = StyleStatusCounts::default();
        for row in rows {
            let (status, count) = row?;
            let count = u64::try_from(count).unwrap_or(0);
            match status.as_str() {
                "published" => counts.published = count,
                "pending" => counts.pending = count,
                "retired" => counts.retired = count,
                _ => {}
            }
        }
        Ok(counts)
    }

    /// 列出库内所有出现过的 owner 标识（按字典序升序，供诊断与状态查询枚举）。
    ///
    /// # Errors
    ///
    /// 查询失败时返回 [`PersonaStoreError`]。
    pub fn list_owner_ids(&self) -> Result<Vec<String>, PersonaStoreError> {
        let mut statement = self.connection.prepare(
            "SELECT owner_id FROM persona_state
             UNION
             SELECT owner_id FROM persona_learned_style
             ORDER BY 1 ASC",
        )?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    /// 列出习得风格；`include_all` 为假时只返回已发布条目。
    ///
    /// # Errors
    ///
    /// 查询失败时返回 [`PersonaStoreError`]。
    pub fn list_styles(
        &self,
        owner_id: &str,
        include_all: bool,
    ) -> Result<Vec<StyleListing>, PersonaStoreError> {
        let mut statement = self.connection.prepare(
            "SELECT style_id, text, status, published_at_ms FROM persona_learned_style
             WHERE owner_id = ?1 AND (?2 OR status = 'published')
             ORDER BY created_at_ms DESC, style_id DESC",
        )?;
        let rows = statement.query_map(params![owner_id, include_all], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<i64>>(3)?,
            ))
        })?;
        let mut listings = Vec::new();
        for row in rows {
            let (style_id, text, status, published_at_ms) = row?;
            listings.push(StyleListing {
                style_id,
                text,
                status,
                published_at_ms: published_at_ms.and_then(|value| u64::try_from(value).ok()),
            });
        }
        Ok(listings)
    }

    /// 退役一条习得风格；条目不存在时返回 `false`。
    ///
    /// 成功退役时在同一写事务内递增 `persona_style_publication.revision`（保留原
    /// `published_at_ms`，不干扰 24 小时发布窗口），使稳定段缓存可按版本号精确失效。
    ///
    /// # Errors
    ///
    /// 存储不可用时返回 [`PersonaStoreError`]。
    pub fn retire_style(
        &mut self,
        owner_id: &str,
        style_id: &str,
    ) -> Result<bool, PersonaStoreError> {
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let updated = transaction.execute(
            "UPDATE persona_learned_style
             SET status = 'retired', retired_reason = COALESCE(retired_reason, 'manual')
             WHERE owner_id = ?1 AND style_id = ?2 AND status != 'retired'",
            params![owner_id, style_id],
        )?;
        if updated > 0 {
            transaction.execute(
                "INSERT INTO persona_style_publication (owner_id, revision, published_at_ms)
                 VALUES (?1, 1, 0)
                 ON CONFLICT(owner_id) DO UPDATE SET
                    revision = persona_style_publication.revision + 1",
                params![owner_id],
            )?;
        }
        transaction.commit()?;
        Ok(updated > 0)
    }
}

fn style_id_for(owner_id: &str, text: &str, now_ms: u64) -> String {
    // 确定性 FNV-1a 64-bit：避免同毫秒写入不同风格发生主键碰撞，同时不引入额外依赖。
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("style-{owner_id}-{now_ms}-{hash:016x}")
}

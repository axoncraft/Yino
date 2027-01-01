//! 人格库行解码、时间戳转换与维护辅助函数。

use super::*;

pub(super) fn prune_transitions(
    transaction: &rusqlite::Transaction<'_>,
    owner_id: &str,
    limit: u32,
) -> Result<(), PersonaStoreError> {
    if limit == 0 {
        transaction.execute(
            "DELETE FROM persona_transitions WHERE owner_id = ?1",
            params![owner_id],
        )?;
        return Ok(());
    }
    let cutoff: Option<(i64, String)> = transaction
        .query_row(
            "SELECT occurred_at_ms, transition_id FROM persona_transitions
             WHERE owner_id = ?1
             ORDER BY occurred_at_ms DESC, transition_id DESC
             LIMIT 1 OFFSET ?2",
            params![owner_id, i64::from(limit)],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((cutoff_ms, cutoff_id)) = cutoff else {
        return Ok(());
    };
    transaction.execute(
        "DELETE FROM persona_transitions
         WHERE owner_id = ?1
           AND (occurred_at_ms < ?2 OR (occurred_at_ms = ?2 AND transition_id <= ?3))",
        params![owner_id, cutoff_ms, cutoff_id],
    )?;
    Ok(())
}

pub(super) struct RawStateRow {
    pub revision: i64,
    pub warmth_offset: i64,
    pub familiarity: i64,
    pub affect: String,
    pub fatigue: String,
    pub mood_p: i64,
    pub mood_a: i64,
    pub mood_d: i64,
    pub emotion_p: i64,
    pub emotion_a: i64,
    pub emotion_d: i64,
    pub failure_streak: i64,
    pub drift_guard: Option<String>,
    pub cause: String,
    pub updated: i64,
}

pub(super) fn decode_state(raw: RawStateRow) -> Result<PersonaState, PersonaStoreError> {
    let to_i64_err =
        |error: std::num::TryFromIntError| PersonaStoreError::Storage(error.to_string());
    let to_i16 = |value: i64| i16::try_from(value).map_err(to_i64_err);
    Ok(PersonaState {
        revision: u64::try_from(raw.revision)
            .map_err(|error| PersonaStoreError::Storage(error.to_string()))?,
        warmth_offset: i8::try_from(raw.warmth_offset)
            .map_err(|error| PersonaStoreError::Storage(error.to_string()))?,
        familiarity: u8::try_from(raw.familiarity)
            .map_err(|error| PersonaStoreError::Storage(error.to_string()))?,
        user_affect: crate::domain::persona_state::UserAffect::parse(&raw.affect),
        fatigue_level: crate::domain::persona_state::FatigueLevel::parse(&raw.fatigue)
            .unwrap_or(crate::domain::persona_state::FatigueLevel::Normal),
        mood_p: to_i16(raw.mood_p)?,
        mood_a: to_i16(raw.mood_a)?,
        mood_d: to_i16(raw.mood_d)?,
        emotion_p: to_i16(raw.emotion_p)?,
        emotion_a: to_i16(raw.emotion_a)?,
        emotion_d: to_i16(raw.emotion_d)?,
        failure_streak: u8::try_from(raw.failure_streak)
            .map_err(|error| PersonaStoreError::Storage(error.to_string()))?,
        drift_guard: raw.drift_guard,
        last_cause: raw.cause,
        updated_at_ms: u64::try_from(raw.updated)
            .map_err(|error| PersonaStoreError::Storage(error.to_string()))?,
    })
}

pub(super) fn to_i64(value: u64) -> Result<i64, PersonaStoreError> {
    i64::try_from(value).map_err(|error| PersonaStoreError::Storage(error.to_string()))
}

pub(super) fn event_now_ms(event: &PersonaEvent) -> u64 {
    match event {
        PersonaEvent::TurnSettled(input) => input.now_ms,
        PersonaEvent::Reset { now_ms, .. } => *now_ms,
    }
}

pub(super) fn ensure_wal(connection: &Connection) -> Result<(), PersonaStoreError> {
    let current: String = connection.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
    if !current.eq_ignore_ascii_case("wal") {
        let _mode: String =
            connection.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
    }
    Ok(())
}

pub(super) fn verify_schema_identity(connection: &Connection) -> Result<(), PersonaStoreError> {
    let identity_table_exists: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='persona_schema_identity')",
        [],
        |row| row.get(0),
    )?;
    if !identity_table_exists {
        return Err(PersonaStoreError::SchemaMismatch {
            found: "缺少身份表".to_owned(),
        });
    }
    let identity: String = connection.query_row(
        "SELECT identity FROM persona_schema_identity LIMIT 1",
        [],
        |row| row.get(0),
    )?;
    if identity != PERSONA_SCHEMA_IDENTITY {
        return Err(PersonaStoreError::SchemaMismatch { found: identity });
    }
    Ok(())
}

//! `yino doctor` 的人格子系统健康检查（只读，不建库、不触发迁移）。

use super::*;
use std::collections::BTreeMap;
use yino_persona::infrastructure::{PersonaStore, PersonaStoreError, persona_store_path};

pub(super) fn doctor_persona_check() -> DoctorCheck {
    let Ok(config_path) = yino_config::ConfigLoader::default_user_config_path() else {
        return DoctorCheck::failed(DOCTOR_CHECK_PERSONA, "无法解析用户配置路径");
    };
    let Ok(root) = yino_config::runtime_yino_root_path(&config_path) else {
        return DoctorCheck::failed(DOCTOR_CHECK_PERSONA, "无法解析 Yino 运行根目录");
    };
    let store_path = persona_store_path(&root);
    if !store_path.exists() {
        return DoctorCheck::ok(
            DOCTOR_CHECK_PERSONA,
            "动态风格引擎就绪 · schema=v2 · 人格库尚未创建（保持基线）",
        );
    }
    let store = match PersonaStore::open_read_only(&store_path) {
        Ok(store) => store,
        Err(PersonaStoreError::SchemaMismatch { found }) if found == "yino-persona-v1" => {
            return DoctorCheck::ok(
                DOCTOR_CHECK_PERSONA,
                "人格库为 schema=v1 待升级，下次写路径打开将自动备份并迁移到 v2",
            );
        }
        Err(error) => {
            return DoctorCheck::failed(DOCTOR_CHECK_PERSONA, format!("人格库不可用：{error}"));
        }
    };

    let owners = store.list_owner_ids().unwrap_or_default();
    let Some(owner) = owners.first() else {
        return DoctorCheck::ok(
            DOCTOR_CHECK_PERSONA,
            "动态风格引擎就绪 · schema=v2 · 人格库尚无状态记录",
        );
    };
    let mut warnings = Vec::new();
    let state_part = match store.load_state(owner) {
        Ok(Some(state)) => {
            let now_ms = yino_time::unix_now_ms();
            let mood = state.decayed_mood_vector(now_ms);
            let emotion = state.decayed_emotion_vector(now_ms);
            let effective_label = mood.effective_with_fast(emotion).label();
            format!(
                "owner={owner} revision={} mood={}({},{},{}) emotion=({},{},{}) fatigue={} streak={} warmth={} familiarity={}",
                state.revision,
                effective_label.as_token(),
                mood.p,
                mood.a,
                mood.d,
                emotion.p,
                emotion.a,
                emotion.d,
                state.decayed_fatigue_level(now_ms).as_token(),
                state.effective_failure_streak(now_ms),
                state.decayed_warmth_offset(now_ms),
                state.familiarity
            )
        }
        Ok(None) => "state=baseline(未写入)".to_owned(),
        Err(error) => {
            warnings.push(format!("state读取失败:{error}"));
            "state=读取失败".to_owned()
        }
    };
    let counts = store.style_status_counts(owner).ok();
    let style_part = counts.map_or_else(
        || "style=未知".to_owned(),
        |counts| {
            format!(
                "style(published={},pending={},retired={})",
                counts.published, counts.pending, counts.retired
            )
        },
    );
    if let Ok(published) = store.published_style(owner) {
        let mut scene_counts: BTreeMap<&str, usize> = BTreeMap::new();
        for entry in &published.entries {
            if entry.scope.starts_with("scene:") {
                *scene_counts.entry(entry.scope.as_str()).or_default() += 1;
            }
        }
        for (scope, count) in scene_counts {
            if count > yino_persona::constants::MAX_PUBLISHED_PER_SCENE_SLOT {
                warnings.push(format!("槽位 {scope} 已发布 {count} 条超出配额"));
            }
        }
    }
    let warn_text = if warnings.is_empty() {
        String::new()
    } else {
        format!(" · 告警：{}", warnings.join("；"))
    };
    DoctorCheck::ok(
        DOCTOR_CHECK_PERSONA,
        format!(
            "动态风格引擎就绪 · schema=v2 · {state_part} · {style_part} · owners={}{warn_text}",
            owners.len()
        ),
    )
}

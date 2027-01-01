//! 人格上下文装配的边界用例。

use std::fs;

use super::*;
use yino_persona::domain::scene_frame::Channel;

/// 结构类用例的装配预算：永不降级，断言只观测结构，不受真实耗时与机器负载影响。
const UNBOUNDED_BUDGET_MS: u64 = u64::MAX;
/// 超预算用例的装配预算：任何耗时都算超限，把「超预算」变成确定输入而非判断依据。
const ZERO_BUDGET_MS: u64 = 0;

fn scene() -> PersonaSceneInput {
    PersonaSceneInput {
        channel: Channel::Cli,
        audience: Audience::Private,
        has_workspace: true,
    }
}

#[test]
fn absent_soul_and_store_produce_builtin_stable_and_dynamic_messages() {
    let root = yino_test_support::test_temp_dir();

    let context =
        load_persona_context_from_root(root.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .expect("缺失文件与人格库不应报错");

    let stable = context.stable.expect("应有内置稳定段");
    assert!(stable.content.starts_with(SESSION_STABLE_SOUL_START_MARKER));
    assert!(stable.content.ends_with(SESSION_STABLE_SOUL_END_MARKER));
    assert!(!stable.cache_excluded);
    assert!(stable.content.contains("[IDENTITY]"));
    assert!(stable.content.contains("name=Yino"));
    assert!(stable.content.contains("[INVARIANTS]"));

    let dynamic = context.dynamic.expect("应有动态段");
    assert!(dynamic.content.starts_with(PERSONA_STATE_START_MARKER));
    assert!(dynamic.content.ends_with(PERSONA_STATE_END_MARKER));
    assert!(dynamic.cache_excluded, "动态段不得进入缓存");
    assert!(dynamic.content.contains("mode:"));
    assert!(context.warnings.is_empty());
    assert!(!context.degraded);
}

#[test]
fn stable_bytes_are_unchanged_across_loads() {
    let root = yino_test_support::test_temp_dir();

    let first =
        load_persona_context_from_root(root.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .unwrap();
    let second =
        load_persona_context_from_root(root.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .unwrap();

    assert_eq!(
        first.stable.unwrap().content,
        second.stable.unwrap().content
    );
}

#[test]
fn assembly_over_budget_degrades_and_keeps_the_turn_alive() {
    let root = yino_test_support::test_temp_dir();
    let context =
        load_persona_context_from_root(root.path(), scene(), Instant::now(), ZERO_BUDGET_MS)
            .expect("降级不应报错");

    assert!(context.degraded, "零预算必须置降级");
    assert!(context.stable.is_some(), "稳定段照常装配");
    assert!(context.dynamic.is_none(), "降级时放弃动态段");
    assert!(
        context
            .warnings
            .iter()
            .any(|warning| warning.contains("降级")),
        "降级必须留下可见告警：{:?}",
        context.warnings
    );
}

/// 库不可达时沿用同一运行根的上一份稳定段，而不是按空 styles 重新装配。
#[test]
fn degraded_load_reuses_the_last_stable_segment_for_the_same_root_and_owner() {
    let cached =
        AgentModelMessage::text("developer", "<stable-persona>沿用上一份</stable-persona>");
    let root = Path::new("persona-test-root-a");
    let other_root = Path::new("persona-test-root-b");
    remember_stable(
        root,
        "owner-a",
        &PublishedStyle {
            revision: 1,
            entries: Vec::new(),
        },
        &Some(cached.clone()),
    );

    assert_eq!(cached_stable(root, "owner-a").flatten(), Some(cached));
    assert!(
        cached_stable(other_root, "owner-a").is_none(),
        "运行根不同不得复用旧稳定段"
    );
    assert!(
        cached_stable(root, "owner-b").is_none(),
        "同一运行根不同 owner 不得串用稳定段"
    );
}

#[test]
fn cached_read_connection_sees_state_and_published_style_written_after_first_load() {
    let root = yino_test_support::test_temp_dir();
    let store_path_for_cleanup = persona_store_path(root.path());
    let _cache_guard = yino_test_support::DeferredCleanup::new(move || {
        super::clear_persona_store_cache_for_path(&store_path_for_cleanup);
    });
    let identity = root.path().join("identity");
    fs::create_dir_all(&identity).unwrap();
    fs::write(
        identity.join("owner.json"),
        r#"{"schemaVersion":1,"ownerId":"owner_123e4567-e89b-12d3-a456-426614174000"}"#,
    )
    .unwrap();
    let store_path = persona_store_path(root.path());
    let mut store = PersonaStore::open(&store_path).expect("建库");
    let owner = "owner_123e4567-e89b-12d3-a456-426614174000";

    let loaded_before = load_state_and_style(root.path(), Channel::Cli).unwrap();
    let (before, style_before) = (loaded_before.state, loaded_before.style);
    assert_eq!(before.revision, 0);
    assert_eq!(style_before.revision, 0);
    assert!(style_before.entries.is_empty());

    store
        .settle(
            owner,
            &yino_persona::PersonaEvent::TurnSettled(yino_persona::TurnSettledInput {
                final_status: yino_persona::TurnFinalStatus::Completed,
                user_affect: yino_persona::UserAffect::Positive,
                fatigue_level: None,
                persona_drift_bp: 0,
                drift_reason: None,
                now_ms: 1_000,
                observed_failure_streak: None,
                rule_cause: None,
            }),
            Audience::Private,
            "cached-read-connection-test",
        )
        .expect("结算写入");
    store
        .add_pending_style(owner, "少用寒暄，结论先行", "user:turn-1", 1_000)
        .expect("写入待发布风格");
    store.publish_style_if_due(owner, 1_001).expect("发布风格");

    let loaded_after = load_state_and_style(root.path(), Channel::Cli).unwrap();
    let (after, style_after) = (loaded_after.state, loaded_after.style);
    assert_eq!(after.revision, 1, "写入后下一轮装配必须看到新状态");
    assert_eq!(style_after.revision, 1, "必须透传真实发布版本号");
    assert_eq!(
        style_after.entries.len(),
        1,
        "已发布习得风格必须出现在稳定段读取中"
    );

    let loaded =
        load_persona_context_from_root(root.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .expect("装配应成功");
    let content = loaded.stable.expect("应有稳定段").content;
    assert!(content.contains("[LEARNED_STYLE revision=1]"));
    assert!(content.contains("少用寒暄，结论先行"));

    let retired_id = style_after.entries[0].style_id.clone();
    assert!(store.retire_style(owner, &retired_id).unwrap());
    let after_retire = load_state_and_style(root.path(), Channel::Cli).unwrap();
    assert_eq!(after_retire.style.revision, 2, "手动退役必须递增发布版本号");
    assert!(
        after_retire.style.entries.is_empty(),
        "退役后已发布列表应为空"
    );
    let retired_ctx =
        load_persona_context_from_root(root.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .expect("退役后装配应成功");
    let retired_stable = retired_ctx.stable.expect("退役后应有稳定段").content;
    assert!(
        !retired_stable.contains("少用寒暄，结论先行"),
        "退役后稳定段不得再注入旧风格：{retired_stable}"
    );
    assert!(
        store
            .add_pending_style(
                owner,
                "列表每条保持简短",
                "user:turn-2",
                2_000 + yino_persona::constants::STYLE_PUBLISH_INTERVAL_MS,
            )
            .unwrap()
    );
    assert_eq!(
        store
            .publish_style_if_due(
                owner,
                2_001 + yino_persona::constants::STYLE_PUBLISH_INTERVAL_MS,
            )
            .unwrap(),
        Some(3)
    );

    let republished =
        load_persona_context_from_root(root.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .expect("重新发布后装配应成功");
    let content = republished.stable.expect("应有稳定段").content;
    assert!(
        content.contains("[LEARNED_STYLE revision=3]"),
        "条目数仍为 1 时版本号必须反映退役加再发布后的真实发布版本 3：{content}"
    );
    assert!(content.contains("列表每条保持简短"));
}

#[test]
fn warm_persona_cache_prepares_connection_and_snapshot() {
    let root = yino_test_support::test_temp_dir();
    let store_path_for_cleanup = persona_store_path(root.path());
    let _cache_guard = yino_test_support::DeferredCleanup::new(move || {
        super::clear_persona_store_cache_for_path(&store_path_for_cleanup);
    });
    let identity = root.path().join("identity");
    fs::create_dir_all(&identity).unwrap();
    fs::write(
        identity.join("owner.json"),
        r#"{"schemaVersion":1,"ownerId":"owner_123e4567-e89b-12d3-a456-426614174000"}"#,
    )
    .unwrap();
    let store_path = persona_store_path(root.path());
    let _store = PersonaStore::open(&store_path).expect("建库");

    warm_persona_cache(root.path());
    let segments = load_state_and_style(root.path(), Channel::Cli)
        .unwrap()
        .segments;
    assert_eq!(segments.connect_us, 0, "预热后应命中池化连接，不再冷开");
    assert_eq!(segments.state_us, 0, "预热后应命中状态快照");
    assert_eq!(segments.style_us, 0, "预热后应命中风格快照");
}

#[test]
fn warm_persona_cache_skips_absent_store_without_creating_it() {
    let root = yino_test_support::test_temp_dir();
    warm_persona_cache(root.path());
    assert!(!persona_store_path(root.path()).exists(), "预热不得建库");
}

#[test]
fn warm_persona_cache_migrates_v1_store_to_v2() {
    let root = yino_test_support::test_temp_dir();
    let store_path = persona_store_path(root.path());
    let store_path_for_cleanup = store_path.clone();
    let _cache_guard = yino_test_support::DeferredCleanup::new(move || {
        super::clear_persona_store_cache_for_path(&store_path_for_cleanup);
    });
    let identity = root.path().join("identity");
    fs::create_dir_all(&identity).unwrap();
    let owner = "owner_123e4567-e89b-12d3-a456-426614174000";
    fs::write(
        identity.join("owner.json"),
        format!(r#"{{"schemaVersion":1,"ownerId":"{owner}"}}"#),
    )
    .unwrap();
    fs::create_dir_all(store_path.parent().expect("父目录")).unwrap();
    let conn = rusqlite::Connection::open(&store_path).expect("创建 v1 库");
    conn.execute_batch(
        "CREATE TABLE persona_schema_identity (identity TEXT PRIMARY KEY NOT NULL);
         INSERT INTO persona_schema_identity (identity) VALUES ('yino-persona-v1');
         CREATE TABLE persona_state (
             owner_id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL,
             warmth_offset INTEGER NOT NULL, familiarity INTEGER NOT NULL,
             user_affect TEXT NOT NULL, failure_streak INTEGER NOT NULL,
             drift_guard TEXT, last_cause TEXT NOT NULL, updated_at_ms INTEGER NOT NULL
         );
         CREATE TABLE persona_transitions (
             transition_id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL,
             from_revision INTEGER NOT NULL, to_revision INTEGER NOT NULL,
             event_json TEXT NOT NULL, cause TEXT NOT NULL,
             idempotency_key TEXT NOT NULL UNIQUE, occurred_at_ms INTEGER NOT NULL
         );
         CREATE TABLE persona_learned_style (
             style_id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL,
             text TEXT NOT NULL, evidence_ref TEXT NOT NULL,
             status TEXT NOT NULL, created_at_ms INTEGER NOT NULL,
             published_at_ms INTEGER
         );
         CREATE TABLE persona_style_publication (
             owner_id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL,
             published_at_ms INTEGER NOT NULL
         );",
    )
    .expect("初始化 v1 schema");
    drop(conn);

    warm_persona_cache(root.path());
    let ro = PersonaStore::open_read_only(&store_path).expect("预热后应已迁移为 v2");
    assert_eq!(ro.load_state(owner).expect("读状态"), None);
}

#[test]
fn last_stable_cache_is_isolated_across_runtime_roots() {
    let root_a = yino_test_support::test_temp_dir();
    let root_b = yino_test_support::test_temp_dir();
    let path_a = persona_store_path(root_a.path());
    let path_b = persona_store_path(root_b.path());
    let cleanup_a = path_a.clone();
    let cleanup_b = path_b.clone();
    let _guard = yino_test_support::DeferredCleanup::new(move || {
        super::clear_persona_store_cache_for_path(&cleanup_a);
        super::clear_persona_store_cache_for_path(&cleanup_b);
    });
    let owner = "owner_123e4567-e89b-12d3-a456-426614174000";
    for root in [root_a.path(), root_b.path()] {
        let identity = root.join("identity");
        fs::create_dir_all(&identity).unwrap();
        fs::write(
            identity.join("owner.json"),
            format!(r#"{{"schemaVersion":1,"ownerId":"{owner}"}}"#),
        )
        .unwrap();
    }

    let mut store_a = PersonaStore::open(&path_a).unwrap();
    store_a
        .add_pending_style(owner, "回答保持简短直接", "user:turn-a", 1_000)
        .unwrap();
    store_a
        .publish_style_if_due(
            owner,
            1_001 + yino_persona::constants::STYLE_PUBLISH_INTERVAL_MS,
        )
        .unwrap();
    drop(store_a);

    let mut store_b = PersonaStore::open(&path_b).unwrap();
    store_b
        .add_pending_style(owner, "先给出结论再展开细节", "user:turn-b", 1_000)
        .unwrap();
    store_b
        .publish_style_if_due(
            owner,
            1_001 + yino_persona::constants::STYLE_PUBLISH_INTERVAL_MS,
        )
        .unwrap();
    drop(store_b);

    let ctx_a =
        load_persona_context_from_root(root_a.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .expect("装配 A");
    let ctx_b =
        load_persona_context_from_root(root_b.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .expect("装配 B");
    assert!(ctx_a.stable.as_ref().unwrap().content.contains("简短直接"));
    assert!(
        ctx_b
            .stable
            .as_ref()
            .unwrap()
            .content
            .contains("先给出结论")
    );

    let ctx_a_again =
        load_persona_context_from_root(root_a.path(), scene(), Instant::now(), UNBOUNDED_BUDGET_MS)
            .expect("再次装配 A");
    assert!(
        ctx_a_again
            .stable
            .as_ref()
            .unwrap()
            .content
            .contains("简短直接"),
        "不同运行态根的相同 owner 与 revision 不得互相污染 LAST_STABLE 缓存"
    );
}

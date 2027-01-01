//! Schema v2 迁移、回滚、风格槽位收敛与共同记忆轻触冷却测试。

use std::path::Path;

use super::*;
use crate::domain::persona_state::{FatigueLevel, UserAffect};
use crate::domain::style_slot::StyleMeta;

const V1_STYLE_DDL: &str = "
    CREATE TABLE persona_learned_style (
        style_id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        text TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','published','retired')),
        created_at_ms INTEGER NOT NULL,
        published_at_ms INTEGER
    );
";

fn create_v1_library(path: &Path, with_fatigue: bool) {
    let connection = Connection::open(path).expect("创建 v1 库");
    let fatigue_col = if with_fatigue {
        "fatigue_level TEXT NOT NULL DEFAULT 'normal',"
    } else {
        ""
    };
    connection
        .execute_batch(&format!(
            "CREATE TABLE persona_schema_identity (identity TEXT PRIMARY KEY NOT NULL);
             INSERT INTO persona_schema_identity(identity) VALUES('yino-persona-v1');
             CREATE TABLE persona_state (
                 owner_id TEXT PRIMARY KEY NOT NULL,
                 revision INTEGER NOT NULL,
                 warmth_offset INTEGER NOT NULL,
                 familiarity INTEGER NOT NULL,
                 user_affect TEXT NOT NULL,
                 {fatigue_col}
                 failure_streak INTEGER NOT NULL,
                 drift_guard TEXT,
                 last_cause TEXT NOT NULL,
                 updated_at_ms INTEGER NOT NULL
             );
             CREATE TABLE persona_transitions (
                 transition_id TEXT PRIMARY KEY NOT NULL,
                 owner_id TEXT NOT NULL,
                 from_revision INTEGER NOT NULL,
                 to_revision INTEGER NOT NULL,
                 event_json TEXT NOT NULL,
                 cause TEXT NOT NULL,
                 idempotency_key TEXT NOT NULL UNIQUE,
                 occurred_at_ms INTEGER NOT NULL
             );
             CREATE TABLE persona_style_publication (
                 owner_id TEXT PRIMARY KEY NOT NULL,
                 revision INTEGER NOT NULL,
                 published_at_ms INTEGER NOT NULL
             );
             {V1_STYLE_DDL}"
        ))
        .expect("写入 v1 DDL");
}

fn insert_v1_style(connection: &Connection, id: &str, text: &str, status: &str, at_ms: i64) {
    connection
        .execute(
            "INSERT INTO persona_learned_style (
                style_id, owner_id, text, evidence_ref, status, created_at_ms, published_at_ms
             ) VALUES (?1, 'owner-a', ?2, 'e://v1', ?3, ?4, ?5)",
            params![
                id,
                text,
                status,
                at_ms,
                if status == "published" {
                    Some(at_ms)
                } else {
                    None
                }
            ],
        )
        .expect("插入 v1 风格");
}

fn column_names(connection: &Connection, table: &str) -> Vec<String> {
    let mut statement = connection
        .prepare(&format!("PRAGMA table_info({table})"))
        .expect("读取表结构");
    statement
        .query_map([], |row| row.get::<_, String>(1))
        .expect("查询列")
        .collect::<Result<Vec<_>, _>>()
        .expect("收集列名")
}

fn backup_path_of(path: &Path) -> std::path::PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(".v1.bak");
    std::path::PathBuf::from(name)
}

#[test]
fn v1_without_fatigue_migrates_with_backup_and_preserves_state() {
    let dir = tempfile::tempdir().expect("临时目录");
    let path = dir.path().join("persona.sqlite3");
    create_v1_library(&path, false);
    {
        let connection = Connection::open(&path).expect("打开 v1 库");
        connection
            .execute(
                "INSERT INTO persona_state (
                    owner_id, revision, warmth_offset, familiarity, user_affect,
                    failure_streak, drift_guard, last_cause, updated_at_ms
                 ) VALUES ('owner-a', 7, 6, 22, 'positive', 1, NULL, '上一轮原因', 12345)",
                [],
            )
            .expect("插入状态");
        insert_v1_style(&connection, "s-keep", "少用寒暄", "published", 1_000);
    }

    let store = PersonaStore::open(&path).expect("写路径自动迁移");
    assert_eq!(PERSONA_SCHEMA_IDENTITY, "yino-persona-v2");
    let version: i64 = store
        .connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .expect("读取 user_version");
    assert_eq!(version, 2);
    let columns = column_names(&store.connection, "persona_state");
    for expected in [
        "fatigue_level",
        "mood_p",
        "mood_a",
        "mood_d",
        "emotion_p",
        "emotion_a",
        "emotion_d",
    ] {
        assert!(
            columns.iter().any(|col| col == expected),
            "缺少列 {expected}"
        );
    }
    let state = store
        .load_state("owner-a")
        .expect("读状态")
        .expect("状态存在");
    assert_eq!(state.revision, 7);
    assert_eq!(state.warmth_offset, 6);
    assert_eq!(state.familiarity, 22);
    assert_eq!(state.user_affect, UserAffect::Positive);
    assert_eq!(state.failure_streak, 1);
    assert_eq!(state.fatigue_level, FatigueLevel::Normal);
    assert_eq!(
        (
            state.mood_p,
            state.mood_a,
            state.mood_d,
            state.emotion_p,
            state.emotion_a,
            state.emotion_d
        ),
        (0, 0, 0, 0, 0, 0)
    );
    drop(store);

    let backup_path = backup_path_of(&path);
    assert!(backup_path.exists(), "迁移前必须生成 .v1.bak");
    let backup_conn = Connection::open(&backup_path).expect("打开备份库");
    let backup_identity: String = backup_conn
        .query_row("SELECT identity FROM persona_schema_identity", [], |row| {
            row.get(0)
        })
        .expect("读备份身份");
    assert_eq!(backup_identity, "yino-persona-v1");
    assert!(
        !column_names(&backup_conn, "persona_state")
            .iter()
            .any(|c| c == "mood_p")
    );
    drop(backup_conn);
    let bytes_before = std::fs::read(&backup_path).expect("读备份字节");

    drop(PersonaStore::open(&path).expect("再次打开已迁移库"));
    assert_eq!(
        std::fs::read(&backup_path).expect("再读备份字节"),
        bytes_before,
        "重复打开不得覆盖 .v1.bak"
    );
}

#[test]
fn v1_style_dedup_and_scene_quota_apply_during_migration() {
    let dir = tempfile::tempdir().expect("临时目录");
    let path = dir.path().join("persona.sqlite3");
    create_v1_library(&path, true);
    {
        let connection = Connection::open(&path).expect("打开 v1 库");
        insert_v1_style(
            &connection,
            "t-1",
            "会话标题控制在20字以内",
            "published",
            1_000,
        );
        insert_v1_style(
            &connection,
            "t-2",
            "会话标题控制在 20 字以内！",
            "pending",
            2_000,
        );
        insert_v1_style(
            &connection,
            "t-3",
            "会话标题尽量简短有力",
            "published",
            3_000,
        );
        insert_v1_style(
            &connection,
            "t-4",
            "会话标题朴实直白好读",
            "published",
            4_000,
        );
        insert_v1_style(&connection, "t-5", "标题控制在30字以内", "published", 5_000);
        insert_v1_style(
            &connection,
            "f-1",
            "飞书通知排版简洁分点",
            "published",
            6_000,
        );
        insert_v1_style(
            &connection,
            "f-2",
            "飞书通知排版简洁分点。",
            "pending",
            7_000,
        );
    }

    let store = PersonaStore::open(&path).expect("迁移并去重");
    let scene_alive: i64 = store
        .connection
        .query_row(
            "SELECT COUNT(*) FROM persona_learned_style
             WHERE owner_id = 'owner-a' AND status != 'retired' AND scope = 'scene:session_title'",
            [],
            |row| row.get(0),
        )
        .expect("统计 scene 存活数");
    assert!(
        scene_alive <= 2,
        "scene 槽位存活不得超过 2，实际 {scene_alive}"
    );
    assert!(scene_alive >= 1, "scene 槽位应保留有效条目");

    let dedup_retired: i64 = store
        .connection
        .query_row(
            "SELECT COUNT(*) FROM persona_learned_style
             WHERE owner_id = 'owner-a' AND status = 'retired' AND retired_reason = 'dedup_v2'",
            [],
            |row| row.get(0),
        )
        .expect("统计 dedup_v2 退役数");
    assert!(dedup_retired >= 2, "近义合并与配额退役应记录 dedup_v2");

    let feishu_alive: i64 = store
        .connection
        .query_row(
            "SELECT COUNT(*) FROM persona_learned_style
             WHERE owner_id = 'owner-a' AND status != 'retired' AND scope = 'channel:feishu'",
            [],
            |row| row.get(0),
        )
        .expect("统计飞书存活数");
    assert_eq!(feishu_alive, 1, "飞书近义条目必须合并为一条");

    let counts = store.style_status_counts("owner-a").expect("状态计数");
    assert!(counts.retired >= dedup_retired as u64);
    let owners = store.list_owner_ids().expect("枚举 owner");
    assert!(owners.contains(&"owner-a".to_owned()));
}

#[test]
fn read_only_open_rejects_v1_without_touching_bytes() {
    let dir = tempfile::tempdir().expect("临时目录");
    let path = dir.path().join("persona.sqlite3");
    create_v1_library(&path, false);
    let before = std::fs::read(&path).expect("读原文件字节");

    let error = PersonaStore::open_read_only(&path).expect_err("v1 只读打开必须失败");
    assert_eq!(
        error,
        PersonaStoreError::SchemaMismatch {
            found: "yino-persona-v1".to_owned()
        }
    );
    assert!(
        error.to_string().contains("自动迁移"),
        "错误文案应提示写路径升级：{error}"
    );
    assert_eq!(std::fs::read(&path).expect("复读原文件字节"), before);
    assert!(!backup_path_of(&path).exists(), "只读失败不得生成备份");
}

#[test]
fn migration_failure_rolls_back_ddl_and_dml() {
    let dir = tempfile::tempdir().expect("临时目录");
    let path = dir.path().join("persona.sqlite3");
    create_v1_library(&path, false);
    {
        let connection = Connection::open(&path).expect("打开 v1 库");
        insert_v1_style(&connection, "keep-1", "少用寒暄", "pending", 1_000);
        connection
            .execute_batch(
                "CREATE TRIGGER fail_mig BEFORE UPDATE ON persona_schema_identity
                 BEGIN SELECT RAISE(ABORT, 'injected'); END;",
            )
            .expect("创建失败触发器");
    }

    assert!(
        PersonaStore::open(&path).is_err(),
        "触发器注入失败必须让 open 失败"
    );
    let raw = Connection::open(&path).expect("raw 打开检查");
    let identity: String = raw
        .query_row("SELECT identity FROM persona_schema_identity", [], |row| {
            row.get(0)
        })
        .expect("读 identity");
    assert_eq!(identity, "yino-persona-v1", "identity 必须回滚为 v1");
    let state_cols = column_names(&raw, "persona_state");
    assert!(
        !state_cols
            .iter()
            .any(|c| c == "mood_p" || c == "fatigue_level")
    );
    let style_cols = column_names(&raw, "persona_learned_style");
    assert!(
        !style_cols.iter().any(|c| c == "category"),
        "风格新列 DDL 必须回滚"
    );
    let touch_tables: i64 = raw
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='persona_memory_touch'",
            [],
            |row| row.get(0),
        )
        .expect("查 touch 表");
    assert_eq!(touch_tables, 0, "touch 表创建必须回滚");
}

#[test]
fn style_variants_merge_and_touch_cooldown_tracks_counts() {
    let dir = tempfile::tempdir().expect("临时目录");
    let path = dir.path().join("persona.sqlite3");
    let mut store = PersonaStore::open(&path).expect("打开 v2 库");

    let variants = [
        "结论先行",
        "结论先行。",
        " 结论先行 ",
        "结 论 先 行",
        "结论先行\n",
    ];
    let mut inserted_variants = 0_usize;
    for round in 0..8_u64 {
        for (index, variant) in variants.iter().enumerate() {
            let now_ms = 10_000 + round * 10 + index as u64;
            if store
                .add_pending_style("owner-a", variant, "e://var", now_ms)
                .unwrap()
            {
                inserted_variants += 1;
            }
        }
    }
    assert_eq!(inserted_variants, 1, "40 个归一化等价变体只允许插入 1 条");

    for index in 0..20_u64 {
        assert!(
            store
                .add_pending_style(
                    "owner-a",
                    &format!("要点编号第{index}条"),
                    "e://n",
                    20_000 + index
                )
                .unwrap()
        );
    }

    let scene_hint = StyleMeta {
        category: "delivery".to_owned(),
        scope: "scene:session_title".to_owned(),
        polarity: "prefer".to_owned(),
    };
    for (index, text) in [
        "场景标题控制长度",
        "场景标题突出对象",
        "场景标题避免空泛",
        "场景标题口语自然",
    ]
    .iter()
    .enumerate()
    {
        store
            .add_pending_style_with_slot(
                "owner-a",
                text,
                "e://scene",
                Some(&scene_hint),
                30_000 + index as u64,
            )
            .expect("写入场景风格");
    }

    store
        .publish_style_if_due(
            "owner-a",
            30_000 + crate::constants::STYLE_PUBLISH_INTERVAL_MS,
        )
        .expect("发布风格");
    let published = store.published_style("owner-a").unwrap();
    assert!(published.entries.len() <= crate::constants::MAX_PUBLISHED_STYLE);
    let scene_published: i64 = store
        .connection
        .query_row(
            "SELECT COUNT(*) FROM persona_learned_style
             WHERE owner_id = 'owner-a' AND status = 'published' AND scope = 'scene:session_title'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(scene_published <= 2, "scene 已发布配额不得超过 2");

    let cooldown_ms = 1_000;
    assert!(
        store
            .claim_memory_touch("owner-a", "mem://c1", 1_000, cooldown_ms)
            .unwrap(),
        "首次轻触应抢到冷却配额"
    );
    assert!(
        !store
            .claim_memory_touch("owner-a", "mem://c1", 1_500, cooldown_ms)
            .unwrap(),
        "冷却期内的重复轻触必须被拒绝"
    );
    assert!(
        store
            .claim_memory_touch("owner-a", "mem://c2", 2_000, cooldown_ms)
            .unwrap()
    );
    let all_touches = store.recent_memory_touches("owner-a", 0).unwrap();
    assert_eq!(
        all_touches,
        vec!["mem://c2".to_owned(), "mem://c1".to_owned()]
    );
    assert_eq!(
        store.recent_memory_touches("owner-a", 1_200).unwrap(),
        vec!["mem://c2".to_owned()]
    );
    let (last_touched_ms, touch_count): (i64, i64) = store
        .connection
        .query_row(
            "SELECT last_touched_ms, touch_count FROM persona_memory_touch
             WHERE owner_id = 'owner-a' AND card_uri = 'mem://c1'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!(last_touched_ms, 1_000, "冷却期内失败不得刷新时间");
    assert_eq!(touch_count, 1, "冷却期内失败不得累加计数");
}

#[test]
fn claim_memory_touch_is_atomic_across_connections_and_monotonic() {
    let dir = tempfile::tempdir().expect("临时目录");
    let path = dir.path().join("persona.sqlite3");
    drop(PersonaStore::open(&path).expect("创建 v2 库"));

    let mut store_a = PersonaStore::open(&path).expect("连接 A");
    let mut store_b = PersonaStore::open(&path).expect("连接 B");
    assert!(
        store_a
            .claim_memory_touch("owner-a", "mem://x", 10_000, 5_000)
            .unwrap(),
        "首次轻触应抢到配额"
    );
    assert!(
        !store_b
            .claim_memory_touch("owner-a", "mem://x", 11_000, 5_000)
            .unwrap(),
        "冷却期内的第二次轻触必须被原子拒绝"
    );
    assert!(
        !store_b
            .claim_memory_touch("owner-a", "mem://x", 9_000, 5_000)
            .unwrap(),
        "早于上次时间的请求不得抢占成功"
    );
    assert!(
        store_b
            .claim_memory_touch("owner-a", "mem://x", 15_000, 5_000)
            .unwrap(),
        "到达冷却边界后应允许再次轻触"
    );

    let raw = Connection::open(&path).expect("只读核验连接");
    let (last_ms, count): (i64, i64) = raw
        .query_row(
            "SELECT last_touched_ms, touch_count FROM persona_memory_touch WHERE owner_id='owner-a' AND card_uri='mem://x'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("读取轻触行");
    assert_eq!(last_ms, 15_000, "冷却时间戳不得被迟到旧请求回退");
    assert_eq!(count, 2, "冷却期内的失败请求不得累加 touch_count");
    drop(raw);

    let barrier = std::sync::Arc::new(std::sync::Barrier::new(8));
    let handles: Vec<_> = (0..8)
        .map(|_| {
            let p = path.clone();
            let b = std::sync::Arc::clone(&barrier);
            std::thread::spawn(move || {
                let mut writer = PersonaStore::open(&p).expect("并发线程打开写库");
                b.wait();
                writer
                    .claim_memory_touch("owner-a", "mem://race", 100_000, 50_000)
                    .unwrap()
            })
        })
        .collect();
    let wins = handles
        .into_iter()
        .map(|h| h.join().expect("并发线程不 panic") as usize)
        .sum::<usize>();
    assert_eq!(
        wins, 1,
        "8 个并发连接同一冷却窗口内必须且只能有一个抢占成功"
    );
}

#[test]
fn concurrent_v1_open_migrates_once_with_valid_backup() {
    let dir = tempfile::tempdir().expect("临时目录");
    let path = dir.path().join("persona.sqlite3");
    create_v1_library(&path, true);
    let seq_path = dir.path().join("seq.sqlite3");
    create_v1_library(&seq_path, true);
    for p in [&path, &seq_path] {
        let connection = Connection::open(p).expect("打开 v1 库");
        for i in 0..8_i64 {
            insert_v1_style(
                &connection,
                &format!("s-{i}"),
                "少用寒暄",
                "published",
                1_000 + i,
            );
        }
    }
    drop(PersonaStore::open(&seq_path).expect("顺序迁移对照库"));
    let summary_rows = |p: &Path| -> Vec<(String, String, String, i64, i64)> {
        let conn = Connection::open(p).expect("打开统计连接");
        let mut stmt = conn
            .prepare(
                "SELECT status, category, scope, COUNT(*), COALESCE(SUM(confidence_bp), 0)
                 FROM persona_learned_style GROUP BY status, category, scope ORDER BY status, category, scope",
            )
            .expect("准备统计 SQL");
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            })
            .expect("查询风格分布");
        rows.map(|r| r.expect("风格分布行")).collect()
    };

    let barrier = std::sync::Arc::new(std::sync::Barrier::new(6));
    let handles: Vec<_> = (0..6)
        .map(|_| {
            let p = path.clone();
            let b = std::sync::Arc::clone(&barrier);
            std::thread::spawn(move || {
                b.wait();
                drop(PersonaStore::open(&p).expect("并发打开迁移必须全部成功"));
            })
        })
        .collect();
    for h in handles {
        h.join().expect("迁移线程不 panic");
    }

    let bak = backup_path_of(&path);
    let bak_conn = Connection::open(&bak).expect("备份文件必须可独立打开且完整");
    let bak_identity: String = bak_conn
        .query_row(
            "SELECT identity FROM persona_schema_identity LIMIT 1",
            [],
            |row| row.get(0),
        )
        .expect("读取备份身份");
    assert_eq!(
        bak_identity, "yino-persona-v1",
        "备份必须保持迁移前 v1 快照"
    );

    for entry in std::fs::read_dir(dir.path()).expect("读目录") {
        let name = entry
            .expect("目录项")
            .file_name()
            .to_string_lossy()
            .into_owned();
        assert!(
            !name.contains(".v1.bak.tmp-"),
            "不得残留临时备份文件：{name}"
        );
    }

    let migrated = Connection::open(&path).expect("打开迁移后库");
    migrated
        .execute("DROP INDEX persona_memory_touch_owner_time", [])
        .expect("删除 touch 索引以验证 v2 补建");
    drop(migrated);
    assert!(
        !summary_rows(&seq_path).is_empty(),
        "对照库必须存在非空风格行"
    );
    assert_eq!(
        summary_rows(&path),
        summary_rows(&seq_path),
        "并发迁移结果必须与单次顺序迁移完全一致，不得二次执行去重合并"
    );

    drop(PersonaStore::open(&path).expect("再次打开已迁移 v2 库"));
    let reopened = Connection::open(&path).expect("重开核验连接");
    let index_back: bool = reopened
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='index' AND name='persona_memory_touch_owner_time')",
            [],
            |row| row.get(0),
        )
        .expect("查询 touch 索引");
    assert!(
        index_back,
        "已迁移 v2 库缺少 touch 索引时写路径打开必须幂等补建"
    );
}

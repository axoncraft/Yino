//! 未收口轮次修复：真实落盘与「只修尾部」缺陷的回归。
//!
//! 独立成文是为了守住 `tests/mod.rs` 的单文件行数上限；判据集中在这里，是因为
//! 「修哪些轮次」直接决定会话能否再起一轮。

use super::{TargetThreadOnlyStore, root, settings, turn};
use crate::{
    CompactThreadCommand, JsonlThreadEventStore, StartThreadCommand, ThreadCompaction, ThreadEvent,
    ThreadEventRecord, ThreadEventStore as _, ThreadService, ThreadSource, TurnStatus,
};

/// 端到端：真实 JSONL 存储上把崩溃遗留的 Active 尾轮收口成中断，并解除激活。
///
/// 这条覆盖单测覆盖不到的两段：一次原子的事件落盘，以及落盘后激活状态真的被解除
/// （解除才会让下一轮 `start_turn` 放行，否则会话永久卡死）。
#[test]
fn repair_open_turns_closes_a_crashed_tail_turn_on_real_storage() {
    let root = root("jsonl-turn-repair");
    let service = ThreadService::new(JsonlThreadEventStore);
    service
        .start_thread(
            &root,
            StartThreadCommand {
                thread_id: "thread".to_owned(),
                session_root_id: "thread".to_owned(),
                parent_thread_id: None,
                forked_from_thread_id: None,
                source: ThreadSource::CliRun,
                ephemeral: false,
                settings: settings(),
                created_at_ms: 100,
                // 崩溃现场：进程在轮次中途退出，尾轮停在 Active。
                turn: turn("crashed", 0, TurnStatus::Active),
            },
        )
        .unwrap();

    let outcome = service
        .repair_open_turns(
            &root,
            crate::RepairOpenTurnsCommand {
                thread_id: "thread".to_owned(),
                recorded_at_ms: 200,
            },
        )
        .unwrap();

    let crate::TurnRepairOutcome::Repaired { turn_ids, .. } = &outcome else {
        panic!("应真的收口而不是判定已平衡：{outcome:?}");
    };
    assert_eq!(turn_ids, &vec!["crashed".to_owned()]);
    let detail = service.read_thread(&root, "thread").unwrap();
    assert_eq!(
        detail.turns.last().expect("仍有轮次").status,
        TurnStatus::Interrupted,
        "尾轮必须变成中断"
    );
    assert!(
        service
            .read_thread_activation(&root, "thread")
            .unwrap()
            .active_turn_id
            .is_none(),
        "激活必须解除，否则下一轮永远起不来"
    );
}

/// 回归：尾部已完成、残留落在中间时，收口必须覆盖全部残留。
///
/// 只修尾部的实现在这里返回 `Balanced`（尾部已 `Completed`）且零写入，残留轮次因此
/// 永远占着激活槽，`start_turn` 随后一直拒绝，线上表现就是「重发也起不来」。
#[test]
fn repair_open_turns_closes_residual_under_a_settled_tail() {
    let root = root("jsonl-turn-repair-residual");
    let service = ThreadService::new(JsonlThreadEventStore);
    service
        .start_thread(
            &root,
            StartThreadCommand {
                thread_id: "thread".to_owned(),
                session_root_id: "thread".to_owned(),
                parent_thread_id: None,
                forked_from_thread_id: None,
                source: ThreadSource::CliRun,
                ephemeral: false,
                settings: settings(),
                created_at_ms: 100,
                turn: turn("stale", 0, TurnStatus::Active),
            },
        )
        .unwrap();

    // 再叠一轮并把它收口：尾部因此是 Completed，残留落在中间。
    let schema_version = JsonlThreadEventStore
        .read_all(&root)
        .unwrap()
        .first()
        .expect("起始事件")
        .schema_version;
    let base_sequence = service
        .read_thread_activation(&root, "thread")
        .unwrap()
        .next_sequence;
    for (offset, event) in [
        ThreadEvent::TurnStarted {
            turn: turn("tail", 1, TurnStatus::Active),
        },
        ThreadEvent::TurnCompleted {
            turn: turn("tail", 1, TurnStatus::Completed),
        },
    ]
    .into_iter()
    .enumerate()
    {
        let sequence = base_sequence + offset as u64;
        JsonlThreadEventStore
            .append(
                &root,
                &ThreadEventRecord {
                    schema_version,
                    thread_id: "thread".to_owned(),
                    sequence,
                    recorded_at_ms: 100 + sequence,
                    event,
                },
            )
            .unwrap();
    }

    let outcome = service
        .repair_open_turns(
            &root,
            crate::RepairOpenTurnsCommand {
                thread_id: "thread".to_owned(),
                recorded_at_ms: 300,
            },
        )
        .unwrap();

    let crate::TurnRepairOutcome::Repaired { turn_ids, .. } = &outcome else {
        panic!("中间残留必须被收口，实际得到 {outcome:?}");
    };
    assert_eq!(turn_ids, &vec!["stale".to_owned()]);
    assert!(
        service
            .read_thread_activation(&root, "thread")
            .unwrap()
            .active_turn_id
            .is_none(),
        "残留清掉后激活必须解除"
    );
}

/// 已平衡的历史必须零写入，否则重复调用会不断追加终态事件。
#[test]
fn repair_open_turns_is_zero_write_when_history_is_balanced() {
    let store = TargetThreadOnlyStore::default();
    let service = ThreadService::new(store.clone());
    let root = std::path::PathBuf::from("yino-root");
    let outcome = service
        .repair_open_turns(
            &root,
            crate::RepairOpenTurnsCommand {
                thread_id: "thread-1".to_owned(),
                recorded_at_ms: 1,
            },
        )
        .expect("已平衡的历史不该报错");

    assert_eq!(outcome, crate::TurnRepairOutcome::Balanced);
    assert!(
        store.appended().is_empty(),
        "Balanced 必须零写入，否则重复调用会不断追加终态事件"
    );
}

/// 序列冲突必须返回结构化错误：调用方据此重读重算，而不是把冲突当成普通失败。
#[test]
fn append_at_expected_sequence_reports_structured_sequence_conflict() {
    let root = root("jsonl-sequence-conflict");
    let service = ThreadService::new(JsonlThreadEventStore);
    service
        .start_thread(
            &root,
            StartThreadCommand {
                thread_id: "thread".to_owned(),
                session_root_id: "thread".to_owned(),
                parent_thread_id: None,
                forked_from_thread_id: None,
                source: ThreadSource::CliRun,
                ephemeral: false,
                settings: settings(),
                created_at_ms: 100,
                turn: turn("done", 0, TurnStatus::Completed),
            },
        )
        .unwrap();

    let error = JsonlThreadEventStore
        .append_at_expected_sequence(
            &root,
            &ThreadEventRecord {
                schema_version: crate::application::THREAD_EVENT_SCHEMA_VERSION,
                thread_id: "thread".to_owned(),
                sequence: 1,
                recorded_at_ms: 200,
                event: ThreadEvent::ThreadResumed,
            },
            0,
        )
        .expect_err("过期期望序号必须被拒绝");
    assert_eq!(
        error,
        crate::ThreadEventStoreError::SequenceConflict {
            expected: 0,
            actual: 1,
        }
    );
    assert_eq!(
        error.to_string(),
        "thread event sequence conflict: expected=0 actual=1"
    );
}

/// 历史遗留的重复轮次检查点（同一 turn_id 同时有 interrupted 与旧 active）：
/// 投影唯一化且终态优先，激活不再误判，修复保持幂等零写入。
#[test]
fn duplicate_checkpoint_turns_are_normalized_and_repair_is_idempotent() {
    let root = root("jsonl-turn-repair-duplicate-checkpoint");
    let service = ThreadService::new(JsonlThreadEventStore);
    service
        .start_thread(
            &root,
            StartThreadCommand {
                thread_id: "thread".to_owned(),
                session_root_id: "thread".to_owned(),
                parent_thread_id: None,
                forked_from_thread_id: None,
                source: ThreadSource::CliRun,
                ephemeral: false,
                settings: settings(),
                created_at_ms: 100,
                turn: turn("crashed", 0, TurnStatus::Interrupted),
            },
        )
        .unwrap();
    let mut detail = service.read_thread(&root, "thread").unwrap();
    // 模拟旧检查点：同一轮次先是一条 interrupted，又被旧快照追加了一条 active。
    detail.turns[0].status = TurnStatus::Interrupted;
    detail.turns[0].interrupted_at_ms = Some(150);
    let mut stale = detail.turns[0].clone();
    stale.status = TurnStatus::Active;
    stale.interrupted_at_ms = None;
    detail.turns.push(stale);
    JsonlThreadEventStore
        .append(
            &root,
            &ThreadEventRecord {
                schema_version: crate::application::THREAD_EVENT_SCHEMA_VERSION,
                thread_id: "thread".to_owned(),
                sequence: 2,
                recorded_at_ms: 200,
                event: ThreadEvent::ThreadCheckpoint { detail },
            },
        )
        .unwrap();

    let projected = service.read_thread(&root, "thread").unwrap();
    assert_eq!(projected.turns.len(), 1, "重复 turn_id 必须唯一化");
    assert_eq!(
        projected.turns[0].status,
        TurnStatus::Interrupted,
        "终态必须压过旧 active 副本"
    );
    assert!(
        service
            .read_thread_activation(&root, "thread")
            .unwrap()
            .active_turn_id
            .is_none(),
        "残留的旧 active 副本不得被算作未收口"
    );

    let before = JsonlThreadEventStore
        .read_thread(&root, "thread")
        .unwrap()
        .len();
    for round in 0..2 {
        let outcome = service
            .repair_open_turns(
                &root,
                crate::RepairOpenTurnsCommand {
                    thread_id: "thread".to_owned(),
                    recorded_at_ms: 300 + round,
                },
            )
            .unwrap();
        assert_eq!(
            outcome,
            crate::TurnRepairOutcome::Balanced,
            "第 {round} 轮应判定已平衡"
        );
    }
    let after = JsonlThreadEventStore
        .read_thread(&root, "thread")
        .unwrap()
        .len();
    assert_eq!(after, before, "已平衡的重复检查点不得再追加收口事件");

    // 下次压缩写出的检查点也必须只带唯一轮次。
    service
        .compact_thread(
            &root,
            CompactThreadCommand {
                thread_id: "thread".to_owned(),
                recorded_at_ms: 400,
                expected_sequence: 2,
                compaction: ThreadCompaction {
                    history_json: "[]".to_owned(),
                    through_sequence: 0,
                    checkpoint_text: "摘要".to_owned(),
                    recorded_at_ms: 400,
                    boundary: None,
                },
            },
        )
        .unwrap();
    let records = JsonlThreadEventStore.read_thread(&root, "thread").unwrap();
    let ThreadEvent::ThreadCheckpoint { detail } = &records.last().expect("应有检查点").event
    else {
        panic!("压缩后最后一条必须是检查点");
    };
    assert_eq!(detail.turns.len(), 1, "写入的检查点不得再带重复轮次");
}

/// 修复返回值直接携带更新后的投影，调用方不必再全量重读一次线程。
#[test]
fn repair_with_detail_returns_updated_projection() {
    let root = root("jsonl-turn-repair-detail");
    let service = ThreadService::new(JsonlThreadEventStore);
    service
        .start_thread(
            &root,
            StartThreadCommand {
                thread_id: "thread".to_owned(),
                session_root_id: "thread".to_owned(),
                parent_thread_id: None,
                forked_from_thread_id: None,
                source: ThreadSource::CliRun,
                ephemeral: false,
                settings: settings(),
                created_at_ms: 100,
                turn: turn("crashed", 0, TurnStatus::Active),
            },
        )
        .unwrap();

    let (outcome, detail) = service
        .repair_open_turns_with_detail(
            &root,
            crate::RepairOpenTurnsCommand {
                thread_id: "thread".to_owned(),
                recorded_at_ms: 200,
            },
        )
        .unwrap();
    let crate::TurnRepairOutcome::Repaired { turn_ids, .. } = outcome else {
        panic!("应真的收口：{outcome:?}");
    };
    assert_eq!(turn_ids, vec!["crashed".to_owned()]);
    let detail = detail.expect("修复后应返回更新后的投影");
    assert_eq!(detail.turns[0].status, TurnStatus::Interrupted);
    assert_eq!(detail.turns[0].interrupted_at_ms, Some(200));
    assert_eq!(
        detail,
        service.read_thread(&root, "thread").unwrap(),
        "内存投影必须与磁盘重读结果一致"
    );
}

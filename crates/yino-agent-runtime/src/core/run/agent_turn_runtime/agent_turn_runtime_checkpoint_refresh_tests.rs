//! 换窗前 `CheckpointRefresh` 回合的抑制与正文保真回归测试。

use super::*;

struct RefreshSteerSource {
    pending: std::cell::RefCell<Vec<AgentTurnSteerInput>>,
}

impl RefreshSteerSource {
    fn new() -> Self {
        Self {
            pending: std::cell::RefCell::new(Vec::new()),
        }
    }

    fn enqueue(&self, text: &str) {
        self.pending.borrow_mut().push(AgentTurnSteerInput {
            message: AgentModelMessage::text("user", text),
            quoted_message: None,
        });
    }
}

impl AgentTurnSteerSource for RefreshSteerSource {
    fn drain(&self) -> Vec<AgentTurnSteerInput> {
        std::mem::take(&mut *self.pending.borrow_mut())
    }

    fn close_and_drain(&self) -> Vec<AgentTurnSteerInput> {
        std::mem::take(&mut *self.pending.borrow_mut())
    }

    fn reopen(&self) {}
}

fn stream_with_usage(text: &str, prompt_tokens: u64) -> crate::ProviderStreamingTransportOutcome {
    let sse = format!(
        "data: {{\"choices\":[{{\"delta\":{{\"content\":\"{text}\"}},\"finish_reason\":null}}]}}\n\n\
         data: {{\"choices\":[{{\"delta\":{{}},\"finish_reason\":\"stop\"}}],\"usage\":{{\"prompt_tokens\":{prompt_tokens},\"completion_tokens\":5}}}}\n\n\
         data: [DONE]\n"
    );
    crate::test_stream_outcome(&sse)
}

fn checkpoint_rollover(messages: &[AgentModelMessage]) -> YinoResult<CanonicalCheckpoint> {
    CanonicalCheckpoint::parse(
        "P0:\nTASK:\n继续任务\nCONSTRAINTS:\n保持约束\nVERIFIED:\n已验证\nOPEN:\n无\nTOOLS:\n- none",
        messages,
    )
    .map_err(yino_domain::YinoError::runtime_failure)
}

#[test]
fn checkpoint_refresh_suppresses_internal_text_and_preserves_delivered_answer() {
    let input = test_transport_input();
    let mut rollover = checkpoint_rollover;
    let compression = WindowRolloverRuntime {
        runtime: WindowRolloverPolicyRuntime::new(CompressionPolicy {
            trigger_tokens: 20_000,
            context_window: 32_000,
        })
        .with_post_turn_compaction(50, 32_000),
        rollover: &mut rollover,
    };
    let suppress_flags = std::cell::RefCell::new(Vec::new());
    let calls = std::cell::Cell::new(0_u8);

    let report = AgentTurnRuntime
        .run(
            &input,
            |request| {
                suppress_flags
                    .borrow_mut()
                    .push(request.suppress_assistant_text);
                let attempt = calls.get();
                calls.set(attempt + 1);
                if attempt == 0 {
                    stream_with_usage("正式结论内容", 20_000)
                } else {
                    stream_with_usage("已整理完当前排查状态。", 20_100)
                }
            },
            |_report, _history, _turn_id| {
                Ok::<AgentTurnToolDecision<String>, yino_domain::YinoError>(
                    AgentTurnToolDecision::AwaitExternal {
                        receipts: Vec::new(),
                    },
                )
            },
            None,
            Some(compression),
        )
        .expect("刷新后应正常收口");

    assert_eq!(suppress_flags.into_inner(), vec![false, true]);
    assert_eq!(report.content, "正式结论内容");
    assert_eq!(
        report.content_turn_id, 1,
        "还原正式答复必须指向原答复轮 turn_id，不能取刷新轮 turn_id"
    );
    assert_eq!(
        report.turn_reports.last().map(|item| item.turn_id.0),
        Some(2),
        "确认最后一个 provider 迭代确实是刷新轮 2"
    );
}

#[test]
fn steer_during_checkpoint_refresh_clears_suppression_and_updates_final_content() {
    let input = test_transport_input();
    let steer = RefreshSteerSource::new();
    let mut rollover = checkpoint_rollover;
    let compression = WindowRolloverRuntime {
        runtime: WindowRolloverPolicyRuntime::new(CompressionPolicy {
            trigger_tokens: 20_000,
            context_window: 32_000,
        })
        .with_post_turn_compaction(50, 32_000),
        rollover: &mut rollover,
    };
    let suppress_flags = std::cell::RefCell::new(Vec::new());
    let calls = std::cell::Cell::new(0_u8);

    let report = AgentTurnRuntime
        .run(
            &input,
            |request| {
                suppress_flags
                    .borrow_mut()
                    .push(request.suppress_assistant_text);
                let attempt = calls.get();
                calls.set(attempt + 1);
                match attempt {
                    0 => stream_with_usage("初始答复", 20_000),
                    1 => {
                        steer.enqueue("再补查一项");
                        stream_with_usage("已整理完当前排查状态。", 20_100)
                    }
                    _ => stream_with_usage("追问后的新结论", 20_200),
                }
            },
            |_report, _history, _turn_id| {
                Ok::<AgentTurnToolDecision<String>, yino_domain::YinoError>(
                    AgentTurnToolDecision::AwaitExternal {
                        receipts: Vec::new(),
                    },
                )
            },
            Some(&steer),
            Some(compression),
        )
        .expect("刷新期追问应切回正常用户回合");

    assert_eq!(suppress_flags.into_inner(), vec![false, true, false]);
    assert_eq!(report.content, "追问后的新结论");
    assert_eq!(report.content_turn_id, 3, "追问打断后新答复属于最后一轮 3");
}

#[derive(Default)]
struct RecordingState {
    post_turn: bool,
    committed: Vec<Vec<AgentModelMessage>>,
}

#[derive(Clone, Default)]
struct RecordingTransaction(std::rc::Rc<std::cell::RefCell<RecordingState>>);

impl crate::WindowRolloverTransaction for RecordingTransaction {
    fn prepare(
        &mut self,
        messages: &[AgentModelMessage],
        _turn_id: yino_domain::TurnId,
    ) -> YinoResult<CanonicalCheckpoint> {
        checkpoint_rollover(messages)
    }

    fn set_post_turn(&mut self, post_turn: bool) {
        self.0.borrow_mut().post_turn = post_turn;
    }

    fn commit(
        &mut self,
        _messages: &[AgentModelMessage],
        _checkpoint: &CanonicalCheckpoint,
        replacement: &crate::CompactedHistory,
    ) -> YinoResult<()> {
        self.0
            .borrow_mut()
            .committed
            .push(replacement.messages.clone());
        Ok(())
    }
}

#[test]
fn post_turn_idle_rollover_omits_answered_user_tail_and_keeps_digest_reply() {
    let input = test_transport_input();
    let state = std::rc::Rc::new(std::cell::RefCell::new(RecordingState::default()));
    let mut tx = RecordingTransaction(std::rc::Rc::clone(&state));
    let compression = WindowRolloverRuntime {
        runtime: WindowRolloverPolicyRuntime::new(CompressionPolicy {
            trigger_tokens: 20_000,
            context_window: 32_000,
        })
        .with_post_turn_compaction(50, 32_000),
        rollover: &mut tx,
    };
    let calls = std::cell::Cell::new(0_u8);

    let report = AgentTurnRuntime
        .run(
            &input,
            |_request| {
                let attempt = calls.get();
                calls.set(attempt + 1);
                if attempt == 0 {
                    stream_with_usage("正式结论内容", 20_000)
                } else {
                    stream_with_usage("收到。", 20_100)
                }
            },
            |_report, _history, _turn_id| {
                Ok::<AgentTurnToolDecision<String>, yino_domain::YinoError>(
                    AgentTurnToolDecision::AwaitExternal {
                        receipts: Vec::new(),
                    },
                )
            },
            None,
            Some(compression),
        )
        .expect("post-turn 空闲换窗应正常收口");

    assert_eq!(report.content, "正式结论内容");
    assert_eq!(report.content_turn_id, 1);
    let recorded = state.borrow();
    assert!(
        recorded.post_turn,
        "post-turn 换窗必须通知事务按已完结轮处理"
    );
    assert_eq!(
        recorded.committed.len(),
        1,
        "post-turn 换窗必须真正提交归档"
    );
    let window = &recorded.committed[0];
    assert!(
        !window
            .iter()
            .any(|message| message.role == "user" && message.content == "ping"),
        "post-turn 换窗不得把已答完的 user 请求留在新窗口尾部：{window:?}"
    );
    assert!(
        window.iter().any(|message| {
            message.kind == crate::AgentModelMessageKind::ConversationCheckpoint
        }),
        "新窗口必须带交接 checkpoint"
    );
    let digest = window
        .iter()
        .find(|message| {
            message.kind
                == crate::AgentModelMessageKind::RuntimeNote(
                    crate::AgentRuntimeNoteKind::RolloverDigest,
                )
        })
        .expect("新窗口必须带 rollover-digest");
    assert!(
        digest.content.contains("正式结论内容"),
        "rollover-digest 的 last_reply 必须承接正式答复：{digest:?}"
    );
}

#[test]
fn mid_turn_rollover_keeps_user_tail_and_post_turn_flag_does_not_leak() {
    let policy = WindowRolloverPolicyRuntime::new(CompressionPolicy {
        trigger_tokens: 20_000,
        context_window: 32_000,
    });
    let state = std::rc::Rc::new(std::cell::RefCell::new(RecordingState::default()));
    let mut tx = RecordingTransaction(std::rc::Rc::clone(&state));
    let mut runtime = WindowRolloverRuntime::new(policy, &mut tx);
    let mut events = Vec::new();
    let fresh_tail = || {
        vec![
            AgentModelMessage::text("user", "当前未完成提问"),
            AgentModelMessage::text("assistant", "中途进展"),
        ]
        .into()
    };

    let mut first = fresh_tail();
    let first_outcome = runtime.maybe_compress_requested(
        &mut first,
        Some(20_000),
        yino_domain::TurnId(5),
        &mut events,
    );
    assert!(matches!(first_outcome, CompressionOutcome::Compressed));
    assert!(
        !state.borrow().post_turn,
        "轮中主动换窗不得标记为 post-turn"
    );
    assert!(
        state.borrow().committed[0]
            .iter()
            .any(|message| message.content == "当前未完成提问"),
        "轮中换窗必须保留 active_turn_tail"
    );

    let mut second = fresh_tail();
    let second_outcome = runtime.maybe_compress_post_turn(
        &mut second,
        Some(20_000),
        yino_domain::TurnId(6),
        &mut events,
    );
    assert!(matches!(second_outcome, CompressionOutcome::Compressed));
    assert!(state.borrow().post_turn, "post-turn 换窗必须标记事务");
    assert!(
        !state.borrow().committed[1]
            .iter()
            .any(|message| message.content == "当前未完成提问"),
        "post-turn 换窗不得保留 active_turn_tail"
    );

    let mut third = fresh_tail();
    let third_outcome = runtime.maybe_compress_requested(
        &mut third,
        Some(20_000),
        yino_domain::TurnId(7),
        &mut events,
    );
    assert!(matches!(third_outcome, CompressionOutcome::Compressed));
    assert!(
        !state.borrow().post_turn,
        "post-turn 标志用后必须复位，不得污染后续轮中换窗"
    );
    assert!(
        state.borrow().committed[2]
            .iter()
            .any(|message| message.content == "当前未完成提问")
    );
}

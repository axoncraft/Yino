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

fn checkpoint_rollover(messages: &[AgentModelMessage]) -> AxonResult<CanonicalCheckpoint> {
    CanonicalCheckpoint::parse(
        "P0:\nTASK:\n继续任务\nCONSTRAINTS:\n保持约束\nVERIFIED:\n已验证\nOPEN:\n无\nTOOLS:\n- none",
        messages,
    )
    .map_err(axon_domain::AxonError::runtime_failure)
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
                Ok::<AgentTurnToolDecision<String>, axon_domain::AxonError>(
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
                Ok::<AgentTurnToolDecision<String>, axon_domain::AxonError>(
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
}

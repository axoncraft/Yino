//! turn 收口后的主动换窗策略。
//!
//! 与循环内的 `auto_compaction_threshold` 相互独立：后者管「请求发出前是否必须换」，
//! 这里管「turn 已收口、用户可能马上离开」时要不要提前换掉。
//!
//! 独立成模块只为守住单文件行数上限；数据字段仍留在 [`WindowRolloverPolicyRuntime`] 上。

use super::{CompressionOutcome, WindowRolloverPolicyRuntime, WindowRolloverRuntime};
use crate::{AgentModelHistorySnapshot, AgentTurnEvent};
use axon_domain::TurnId;

impl WindowRolloverPolicyRuntime {
    /// 设置 turn 收口后的主动换窗触发线。
    ///
    /// `percent` 是占模型上下文窗口的百分比（1-100）；0 或越界表示关闭。
    #[must_use]
    pub fn with_post_turn_compaction(mut self, percent: u8, context_window: u64) -> Self {
        self.post_turn_trigger_tokens = (percent > 0 && percent <= 100)
            .then(|| context_window.saturating_mul(u64::from(percent)) / 100);
        self
    }

    /// turn 收口后是否应按配置主动换窗。
    ///
    /// 只用本轮 Provider 实测读数判断；没有实测时一律不触发，避免用估算误伤。
    #[must_use]
    pub(crate) fn post_turn_should_compact(&self, current_context_tokens: Option<u64>) -> bool {
        let Some(trigger) = self.post_turn_trigger_tokens else {
            return false;
        };
        current_context_tokens.is_some_and(|tokens| tokens > 0 && tokens >= trigger)
    }
}

impl WindowRolloverRuntime<'_> {
    /// turn 收口后的空闲换窗：当前轮请求与答复均已交付，不保留 `active_turn_tail`，
    /// 并让 Thread 投影边界按已完结轮处理（详见 `WindowRolloverTransaction::set_post_turn`）。
    pub(crate) fn maybe_compress_post_turn(
        &mut self,
        messages: &mut AgentModelHistorySnapshot,
        current_context_tokens: Option<u64>,
        turn_id: TurnId,
        turn_events: &mut Vec<AgentTurnEvent>,
    ) -> CompressionOutcome {
        self.runtime.post_turn_rollover = true;
        let outcome =
            self.maybe_compress_inner(messages, current_context_tokens, true, turn_id, turn_events);
        self.runtime.post_turn_rollover = false;
        outcome
    }
}

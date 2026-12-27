//! 窗口轮转持久化事务接口（从 `insert_then_compress` 拆出以守住单文件行数上限）。

use super::{CompactedHistory, WindowRolloverValidationMode};
use crate::{AgentModelMessage, CanonicalCheckpoint};
use axon_domain::{AxonResult, TurnId};

/// 窗口轮转持久化事务。
///
/// `prepare` 只能生成 checkpoint，不得归档历史或推进窗口；`commit` 仅在
/// replacement history 完整校验通过后调用。
pub trait WindowRolloverTransaction {
    /// 生成待校验的窗口交接 checkpoint。
    ///
    /// `turn_id` 是这次换窗所属的轮次：事务实现把它带进生命周期事实，界面据此把
    /// 「窗口轮转」行归到真正发生它的那一轮。
    fn prepare(
        &mut self,
        active_messages: &[AgentModelMessage],
        turn_id: TurnId,
    ) -> AxonResult<CanonicalCheckpoint>;

    /// 自动换窗前校验记忆交接；主动换窗同样必须先完成当前窗口保存。
    fn validate_memory_handoff(
        &mut self,
        _validation_mode: WindowRolloverValidationMode,
    ) -> AxonResult<()> {
        Ok(())
    }

    /// 标记本次进入提交阶段的换窗是否发生在当前轮完整交付之后（post-turn 空闲压缩）。
    ///
    /// 每次进入归档提交前都会重设：post-turn 时当前轮请求与答复均已交付，Thread 投影边界
    /// 需把整轮标为已归档，恢复时不再重放该轮；轮中换窗（含 `new_context`）为 false。
    fn set_post_turn(&mut self, _post_turn: bool) {}

    /// 当前记忆窗口 ID；用于给 provider 可见历史渲染稳定 item id 标记。
    fn current_window_id(&mut self) -> Option<String> {
        None
    }

    /// 发布已经通过校验的窗口归档与代际状态。
    fn commit(
        &mut self,
        active_messages: &[AgentModelMessage],
        checkpoint: &CanonicalCheckpoint,
        replacement: &CompactedHistory,
    ) -> AxonResult<()>;

    /// replacement history 已安装后的无失败完成通知。
    fn complete(&mut self) {}

    /// 发布成功换窗后的活动历史，供后续请求与进程重启恢复。
    fn publish_active_window(&mut self, _messages: &[AgentModelMessage]) -> AxonResult<()> {
        Ok(())
    }

    /// 记录本次失败的**具体原因**，供随后的 [`Self::abort`] 投影使用。
    ///
    /// 默认实现忽略：只有真正持有诊断状态的事务才需要覆盖它。有了这条约定，
    /// `abort` 就不必再用「未通过门禁」这类默认文案盖住真实错误。
    /// 换窗是会话自救的唯一动作，失败原因不可辨等于把会话钉死在满上下文。
    fn note_failure_reason(&mut self, _reason: &str) {}

    /// 门禁拒绝属于可自愈的推迟：事务收尾时只清状态，不发布失败事实。
    ///
    /// 默认实现忽略；只有会把推迟与真实失败分开投影的事务才需要覆盖。
    fn note_deferral(&mut self) {}

    /// prepare、校验或 commit 失败后的状态清理通知。
    fn abort(&mut self) {}
}

impl<F> WindowRolloverTransaction for F
where
    F: FnMut(&[AgentModelMessage]) -> AxonResult<CanonicalCheckpoint>,
{
    fn prepare(
        &mut self,
        active_messages: &[AgentModelMessage],
        _turn_id: TurnId,
    ) -> AxonResult<CanonicalCheckpoint> {
        self(active_messages)
    }

    fn commit(
        &mut self,
        _active_messages: &[AgentModelMessage],
        _checkpoint: &CanonicalCheckpoint,
        _replacement: &CompactedHistory,
    ) -> AxonResult<()> {
        Ok(())
    }
}

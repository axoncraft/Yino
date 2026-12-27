//! 统一 turn runtime 公共数据结构与轻量辅助函数。

use axon_domain::TurnId;

use super::events::AgentTurnEvent;
use crate::{
    AgentModelMessage, AgentTurnSteerInput, ProviderStreamingTransportReport, TokenUsageTelemetry,
};

/// 单轮 provider turn 报告。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentTurnIterationReport {
    /// 当前 turn ID。
    pub turn_id: TurnId,
    /// provider transport 报告。
    pub transport_report: ProviderStreamingTransportReport,
}

/// 单轮工具阶段决策。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgentTurnToolDecision<TReceipt> {
    /// 工具已执行并生成下一轮消息。
    Continue {
        /// 当前轮工具回执。
        receipts: Vec<TReceipt>,
        /// 继续下一轮所需消息。
        next_messages: Vec<AgentModelMessage>,
    },
    /// 当前轮需要等待外部审批或外部动作。
    AwaitExternal {
        /// 当前轮已记录的工具回执。
        receipts: Vec<TReceipt>,
    },
}

/// 统一 turn runtime 最终报告。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentTurnRuntimeReport<TReceipt> {
    /// 最终内容。
    pub content: String,
    /// 产出 `content` 的迭代 `turn_id`：post-turn 便签刷新还原正式答复时指向原答复轮，
    /// 使终态 canonical `assistantMessage` 复用原 `partId` 原位合并而非另起气泡。
    pub content_turn_id: u64,
    /// HTTP 状态码。
    pub http_status: u16,
    /// token usage。
    pub token_usage: Option<TokenUsageTelemetry>,
    /// 工具回执。
    pub tool_receipts: Vec<TReceipt>,
    /// 按 turn 聚合的 provider 报告。
    pub turn_reports: Vec<AgentTurnIterationReport>,
    /// 统一 runtime 事件。
    pub turn_events: Vec<AgentTurnEvent>,
    /// 本轮任一 provider step 是否被输出 token 上限截断过。
    ///
    /// 一旦某一步被截断就**保持为真**（与 DSH 的粘性语义一致）：后一步即使正常
    /// 结束，也不能把「这一轮曾被预算掐断」这一事实抹掉，否则终态与退出原因
    /// 会随最后一步的运气而漂移。
    pub max_tokens_truncated: bool,
    /// 本轮内已被折叠成单行定位符的工具回执 `call_id` 列表。
    pub folded_tool_call_ids: Vec<String>,
}

/// 当前 turn 在安全边界吸收运行中用户输入的来源。
pub trait AgentTurnSteerSource {
    /// 取出当前已排队输入，保持后续输入通道开启。
    fn drain(&self) -> Vec<AgentTurnSteerInput>;

    /// 原子关闭输入通道并取出最后一批输入。
    fn close_and_drain(&self) -> Vec<AgentTurnSteerInput>;

    /// 当前 turn 需要继续请求 provider 时重新开放输入通道。
    fn reopen(&self);

    /// 最终答复前仍未终态的后台作业数量（合同 §5.1.6 的 pre-final 守卫判据）。
    ///
    /// 默认 0：不承载后台作业的执行面无需感知作业注册表。
    fn pending_background_jobs(&self) -> usize {
        0
    }
}

/// 守卫提醒正文：告知当前仍有后台作业在跑、无需阻塞等待，避免误导模型轮询。
pub(super) fn pre_final_guard_note(pending_jobs: usize) -> String {
    format!(
        "当前仍有 {pending_jobs} 个后台作业正在运行，无需在此阻塞等待：\
         它们跑完会自动通知（结果会作为一条新消息送到你这里）。\
         如果还有不依赖它们的工作请继续推进；不再需要的作业可用 builtin.job_kill 终止；\
         若当前阶段已可向用户汇报进展，可直接给出最终答复。"
    )
}

/// 换窗前的便签刷新提醒：空闲压缩必须先更新交接便签，再换窗。
///
/// 此时模型已经给出最终答复、turn 即将收口；追加这一轮的唯一目的，
/// 就是把 `checkpoint.md` 刷新成当前阶段的内容，随后再执行换窗。
pub(super) fn checkpoint_refresh_note() -> String {
    "空闲压缩即将换窗，但换窗前必须先更新交接便签。\
这一轮只做一件事：调用 builtin.notes_write_file 整份覆盖写入 checkpoint.md，\
只保留当前目标、已确认事实（含可回查的文件路径、行号与 ID）、未解决问题与下一步；\
细节拆到其他便签文件。不要在这里继续任务，也不要给用户重复答复。"
        .to_owned()
}

/// 换窗前交接便签刷新阶段的状态：避免刷新确认句覆盖已交付的正式回复。
#[derive(Debug, Default)]
pub(super) struct CheckpointRefreshGuard {
    /// 本轮是否已经强制触发过一次刷新，防止重复追加回合。
    pub(super) forced: bool,
    /// 当前是否仍处于刷新便签的内部回合（运行中收到新追问时立即退出）。
    pub(super) active: bool,
    /// 触发刷新前已交付给用户的正式回复正文及其产出的 `turn_id`。
    preserved_reply: Option<(String, u64)>,
}

impl CheckpointRefreshGuard {
    /// 首次进入刷新阶段时记录正式回复并开启内部抑制标记。
    pub(super) fn enter_once(&mut self, content: &str, turn_id: TurnId) -> bool {
        if self.forced {
            return false;
        }
        self.forced = true;
        self.active = true;
        self.preserved_reply =
            (!content.trim().is_empty()).then(|| (content.to_owned(), turn_id.0));
        true
    }

    /// 刷新期间收到新的用户追问：切回正常用户回合，允许新答复成为终态正文。
    pub(super) fn clear_on_steer(&mut self) {
        self.active = false;
        self.preserved_reply = None;
    }

    /// 终态收口时优先还原正式回复，避免被刷新确认句覆盖。
    pub(super) fn finalize_content(
        &mut self,
        fallback: String,
        fallback_turn_id: TurnId,
    ) -> (String, u64) {
        self.preserved_reply
            .take()
            .unwrap_or((fallback, fallback_turn_id.0))
    }
}

pub(super) fn provider_generated_prefix_len(messages: &[AgentModelMessage]) -> usize {
    messages
        .iter()
        .rposition(|message| {
            message
                .provider_metadata
                .as_ref()
                .and_then(|metadata| metadata.tool_calls.as_ref())
                .is_some()
        })
        .map_or(0, |index| index.saturating_add(1))
}

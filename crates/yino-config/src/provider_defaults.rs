//! Yino 内置的供应商调用与上下文压缩默认值。
//!
//! 本模块集中维护流式读取超时、自动压缩阈值与工具结果裁剪的统一基准。

/// provider 流式读取的单次等待上限（毫秒）。
///
/// 同一个看门狗包住每一次流式读取需求，同时覆盖首字节之前与流内空闲，
/// 不再拆分出独立的首字节超时档位。
pub const DEFAULT_STREAM_IDLE_TIMEOUT_MS: u64 = 300_000;

/// 自动压缩的触发比例。
pub const DEFAULT_COMPACTION_THRESHOLD_RATIO: f64 = 0.8;

/// 压缩预留的额外余量（tokens）。
pub const DEFAULT_COMPACTION_HEADROOM_TOKENS: u64 = 65_536;

/// 压缩后保留的最近历史比例（相对可用窗口）。
pub const DEFAULT_COMPACTION_RETAIN_RATIO: f64 = 0.16;

/// 压力触发后仍高于阈值时的额外压缩次数。
pub const DEFAULT_COMPACTION_RETRIES: u32 = 1;

/// 上下文超出错误之后允许的恢复重试次数。
pub const DEFAULT_MAX_OVERFLOW_RETRIES: u32 = 1;

/// 工具结果触发裁剪的字符阈值。
pub const DEFAULT_TOOL_RESULT_PRUNE_THRESHOLD_CHARS: usize = 8_192;

/// 工具结果裁剪后保留的头部字符数。
pub const DEFAULT_TOOL_RESULT_PRUNE_HEAD_CHARS: usize = 4_096;

/// 工具结果裁剪后保留的尾部字符数。
pub const DEFAULT_TOOL_RESULT_PRUNE_TAIL_CHARS: usize = 1_024;

/// 工具结果中段被裁剪时插入的标记文本。
pub const TOOL_RESULT_PRUNE_MARKER: &str = "\n\n[... tool result middle pruned ...]\n\n";

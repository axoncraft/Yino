//! 人格系统的全部阈值与常量。
//!
//! 所有数值集中于此，禁止在业务代码中硬编码，也不新增配置键。

/// 稳定段渲染允许的最大字节数。
///
/// 按 token 口径标定：中文约 1.5 字/token，16 KiB 折合约 3.6k token，与「支持 4k token
/// 左右」的目标一致。该段属 session-stable 缓存前缀且每轮都进上下文，上限是护栏而非填充目标。
pub const STABLE_RENDER_MAX_BYTES: usize = 16_384;

/// 稳定段软门槛：越线只在装配处记 warning 日志，硬上限仍是 [STABLE_RENDER_MAX_BYTES]。
///
/// 取 12 KiB：中文按一字一 token 保守折算约 4096 token，越线时距硬上限仍留 4 KiB 收敛余量。
pub const STABLE_RENDER_SOFT_BYTES: usize = 12_288;

/// 动态段渲染允许的最大字节数。
pub const DYNAMIC_RENDER_MAX_BYTES: usize = 1024;

/// 温度偏移的绝对值上限，避免状态无限漂移。
pub const WARMTH_OFFSET_CLAMP: i8 = 20;

/// 温度偏移的衰减半衰期，单位毫秒，取 6 小时。
pub const WARMTH_HALF_LIFE_MS: u64 = 6 * 60 * 60 * 1_000;

/// 疲劳度的半衰期：每过这段时间，向常态回撤一半。
pub const FATIGUE_HALF_LIFE_MS: u64 = 8 * 60 * 60 * 1_000;

/// 衰减最多折算的次数上限，避免超大间隔下无界循环。
pub const WARMTH_DECAY_MAX_HALVINGS: u32 = 16;

/// 熟悉度上限。
pub const FAMILIARITY_MAX: u8 = 100;

/// 连续失败或中断达到该次数即进入 incident 模式。
pub const INCIDENT_FAILURE_STREAK: u8 = 2;

/// 失败连击空闲清零阈值，单位毫秒，取 2 小时。
pub const FAILURE_STREAK_RESET_MS: u64 = 2 * 60 * 60 * 1_000;

/// 表达漂移触发下一轮纠偏的阈值，单位 basis point。
pub const PERSONA_DRIFT_GUARD_BP: u16 = 7_000;

/// 用户反馈积极时的温度增量。
pub const WARMTH_DELTA_POSITIVE: i8 = 5;

/// 用户受挫时的温度增量，先致意再解决问题。
pub const WARMTH_DELTA_FRUSTRATED: i8 = 3;

/// 群聊场景下的正式度加成。
pub const GROUP_FORMALITY_BONUS: u8 = 20;

/// 稳定段渲染允许的已发布习得风格条数上限。
pub const MAX_PUBLISHED_STYLE: usize = 16;

/// 单条习得风格的字符上限。
pub const MAX_LEARNED_STYLE_CHARS: usize = 120;

/// 习得风格两次发布之间的最小间隔，单位毫秒，取 24 小时。
pub const STYLE_PUBLISH_INTERVAL_MS: u64 = 24 * 60 * 60 * 1_000;

/// 每个 owner 保留的人格转移日志条数上限。
pub const TRANSITION_RETENTION: u32 = 500;

/// 结算写入的并发冲突重试上限。
pub const SETTLEMENT_RETRY_LIMIT: u32 = 3;

/// 人格装配的降级阈值，单位毫秒；超过即放弃动态段。
pub const PERSONA_ASSEMBLY_BUDGET_MS: u64 = 50;

/// 轮前只读查询的 SQLite busy 等待上限；远小于结算路径，避免拖住首字。
pub const PERSONA_READ_BUSY_TIMEOUT_MS: u64 = 200;

/// 结算写路径的 SQLite busy 等待上限；轮前只读路径见 `PERSONA_READ_BUSY_TIMEOUT_MS`。
pub const PERSONA_WRITE_BUSY_TIMEOUT_MS: u64 = 2_000;

/// 建库与 schema 迁移的跨进程互斥锁等待上限，单位毫秒。
pub const PERSONA_MIGRATE_LOCK_TIMEOUT_MS: u64 = 30_000;

/// PAD 单维下限（基点）。
pub const PAD_MIN: i16 = -10_000;
/// PAD 单维上限（基点）。
pub const PAD_MAX: i16 = 10_000;
/// 快态情绪半衰期，单位毫秒，取 20 分钟。
pub const EMOTION_HALF_LIFE_MS: u64 = 20 * 60 * 1_000;
/// 慢态心境半衰期，单位毫秒，取 6 小时。
pub const MOOD_HALF_LIFE_MS: u64 = 6 * 60 * 60 * 1_000;
/// 慢态心境向快态情绪靠拢的惯性系数（基点，1800 即 0.18）。
pub const MOOD_ALPHA_BP: i64 = 1_800;
/// 慢态偏离基线的最小显著半径，低于该值一律归为 `steady`。
pub const MOOD_STEADY_RADIUS_BP: i16 = 1_500;
/// 习得风格语义合并的 bigram Jaccard 阈值（基点，5500 即 0.55）。
pub const STYLE_JACCARD_MERGE_THRESHOLD_BP: u32 = 5_500;
/// 单个 `scene:*` 槽位允许保留的最大已发布条数。
pub const MAX_PUBLISHED_PER_SCENE_SLOT: usize = 2;
/// 风格首次入库默认置信度（基点）。
pub const STYLE_INITIAL_CONFIDENCE_BP: u16 = 6_000;
/// 同语义风格再次命中时的置信度增量（基点）。
pub const STYLE_HIT_CONFIDENCE_STEP_BP: u16 = 1_500;
/// 风格有效分的置信度半衰期（30 天，单位毫秒）。
pub const STYLE_SCORE_HALF_LIFE_MS: u64 = 30 * 24 * 60 * 60 * 1_000;
/// 共同记忆轻触的同一卡片冷却期（7 天，单位毫秒）。
pub const MEMORY_TOUCH_COOLDOWN_MS: u64 = 7 * 24 * 60 * 60 * 1_000;
/// 共同记忆轻触的最低检索分数（基点）。
pub const MEMORY_TOUCH_MIN_SCORE_BP: u16 = 3_200;
/// 共同记忆轻触要求的最低熟悉度。
pub const MEMORY_TOUCH_MIN_FAMILIARITY: u8 = 15;
/// 共同记忆轻触的空闲重逢间隔（6 小时，单位毫秒）。
pub const MEMORY_TOUCH_IDLE_GAP_MS: u64 = 6 * 60 * 60 * 1_000;
/// `stance` 字段最大字节数。
pub const STANCE_MAX_BYTES: usize = 180;
/// `cause` 字段在动态段中的最大字节数。
pub const CAUSE_RENDER_MAX_BYTES: usize = 120;
/// `guard` 字段在动态段中的最大字节数。
pub const GUARD_RENDER_MAX_BYTES: usize = 150;
/// `tone_hint` 字段最大字节数。
pub const TONE_HINT_MAX_BYTES: usize = 32;

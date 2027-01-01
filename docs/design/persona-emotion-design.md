# 人格与情绪系统设计

> 面向维护者与贡献者，说明人格内核、状态机与 PAD 快慢双态心境、习得风格 `LEARNED_STYLE`、持久化 Schema v2、语音声文同源、共同记忆安全轻触以及诊断与评测门禁的设计事实。产品可见行为见 [语音能力](../voice.md)、[CLI 命令参考](../cli.md) 与 [记忆管理系统](../memory-management.md)；长期记忆索引契约见 [记忆系统设计](./memory-system-design.md)。

## 1. 目标与不变量

人格与情绪系统由 `yino-persona`（领域与持久化纯内核）和宿主接线层（`yino-cli` 主会话与语音前脑、`yino-daemon` 语音合成、`yino-memory` 记忆检索过滤）组成。架构不变量：

1. **统一身份与单一事实源**：所有终端、渠道与语音形态共用同一套 `PersonaCore` 基线，身份为 `Yino`（中文名一一 / 依依），不按机器或渠道另起人格名；状态偏移持久化在人格库，基线永不写库覆盖。
2. **稳定段字节级确定**：`render_stable` 对相同 `PersonaCore` 与 `PublishedStyle` 永远产出逐字节相同的字符串，保护 Provider Prompt Cache 与语音 `system` 前缀。
3. **动态段有界且不拼自由原文**：`stance` 与 `tone_hint` 来自封闭映射表，`cause` / `guard` 经字节与字符数双重预算截断；动态内容只进动态尾段，不混入 `system` 静态前缀。
4. **群聊与非私聊零副作用、零私聊泄露**：`Audience::Group` 的状态机转移恒 `changed = false`；非 `DisclosurePolicy::PrivateOnly` 或场景受众为 `group` 时不写人格状态、不发布或采集风格、不触发共同记忆轻触；群聊表达固定中性脱敏。
5. **轮前只读真只读**：`PersonaStore::open_read_only` 使用 SQLite `SQLITE_OPEN_READ_ONLY | SQLITE_OPEN_NO_MUTEX` 打开，不建目录、不建库、不开写事务、不执行迁移；库不存在或 schema 身份不符立即报错返回，由上层降级为基线。
6. **纯整数定点可重放**：PAD 衰减、冲激、惯性跟随与钳制全部用整数基点运算，跨平台逐位一致；时钟回拨经饱和减法按零间隔处理，向量恒夹在 `[-10_000, 10_000]`。
7. **依赖方向受控**：`yino-voice` 零外部与零内部 crate 依赖；`yino-persona` 零 workspace 依赖（仅 `rusqlite`、`serde`、`serde_json`）；不新增任何 `YinoConfig` 配置键，阈值全部集中在 `constants.rs`。

## 2. 存储位置与 Schema v2

人格库默认路径为 `<yino_root>/data/persona/persona.sqlite3`，`persona_store_path(yino_root)` 是唯一拼路径入口。`persona_schema_identity` 表存放身份串 `yino-persona-v2`（常量 `PERSONA_SCHEMA_IDENTITY`），`PRAGMA user_version` 固定为 `2`。连接默认启用 WAL 模式；写路径 busy timeout 为 2,000 ms（`PERSONA_WRITE_BUSY_TIMEOUT_MS`），轮前只读路径 busy timeout 为 200 ms（`PERSONA_READ_BUSY_TIMEOUT_MS`）。

| 表 | 主键 / 约束 | 职责与关键列 |
| --- | --- | --- |
| `persona_schema_identity` | `identity` PK | 单行 schema 身份串（`yino-persona-v2`） |
| `persona_state` | `owner_id` PK | 每个 owner 一行状态偏移：`revision`、`warmth_offset`、`familiarity`、`user_affect`、`fatigue_level`、6 个 PAD 列（`mood_p/mood_a/mood_d/emotion_p/emotion_a/emotion_d`，默认 `0`）、`failure_streak`、`drift_guard`、`last_cause`、`updated_at_ms`（共 16 列） |
| `persona_transitions` | `transition_id` PK，`idempotency_key` UNIQUE | 转移审计日志：`from_revision`、`to_revision`、`event_json`、`cause`、`occurred_at_ms`；每个 owner 仅保留最近 500 条（`TRANSITION_RETENTION`） |
| `persona_learned_style` | `style_id` PK | 习得风格行：`text`、`evidence_ref`、`category`、`scope`、`polarity`、`confidence_bp`（默认 6000）、`hit_count`（默认 1）、`last_hit_ms`、`retired_reason`、`status`（`pending`/`published`/`retired`）、`created_at_ms`、`published_at_ms` |
| `persona_style_publication` | `owner_id` PK | 发布版本与最近发布时间：`revision`、`published_at_ms` |
| `persona_memory_touch` | `(owner_id, card_uri)` 联合 PK | 共同记忆轻触冷却表：`last_touched_ms`、`touch_count`（默认 1） |

索引：`persona_transitions_owner_time(owner_id, occurred_at_ms DESC)`、`persona_learned_style_owner_status(owner_id, status, created_at_ms DESC)`、`persona_learned_style_owner_slot(owner_id, category, scope, status)` 与 `persona_memory_touch_owner_time(owner_id, last_touched_ms DESC)`。

### 2.1 打开与 v1 原地迁移契约

- **只读打开 `open_read_only`**：先检查文件存在（不存在直接报错，不创建），以只读 flags 打开后仅校验 `persona_schema_identity == "yino-persona-v2"`。遇到旧版 `yino-persona-v1` 返回 `SchemaMismatch { found: "yino-persona-v1" }`，文件字节完全不变、不生成备份；Display 文案提示通过写路径打开自动迁移。
- **写路径 `open`（`ensure_schema_v2`）**：
  - 无锁快速路径：身份为 `yino-persona-v2`、`user_version = 2`、`persona_memory_touch_owner_time` 索引存在且 `journal_mode` 已为 WAL 时直接返回，不创建锁文件、不开启写事务。
  - 跨进程迁移锁：未命中快速路径（全新库、v1 库、缺索引、`user_version` 或 journal_mode 待收敛）时，打开 `<库路径>.migrate.lock` 独立连接（busy_timeout 取 `PERSONA_MIGRATE_LOCK_TIMEOUT_MS = 30_000`）并开启 `IMMEDIATE` 事务作为跨进程互斥锁；并发打开者在 SQLite busy handler 上排队（避免并发 `wal_checkpoint` 争抢内部 checkpoint 锁绕过 busy handler 直接报 `SQLITE_BUSY`），拿到锁后先确保主库为 WAL 并复查快速路径，已就绪则提交锁事务直接返回，仅首个进入者执行后续初始化或迁移。身份已是 `yino-persona-v2` 但未就绪时在锁内 `IMMEDIATE` 事务中设 `user_version = 2` 并以 `CREATE INDEX IF NOT EXISTS` 补建缺失索引。
  - 无身份表且库内已有业务表：判定为非人格库，返回 `SchemaMismatch { found: "未知库" }`；未知身份串同样快速失败。
  - 全新空库：在单个 `IMMEDIATE` 事务内执行 `V2_SCHEMA_DDL`、槽位索引、轻触冷却索引、写入身份并设 `user_version = 2` 后提交。
  - 身份为 `yino-persona-v1`：先在**事务外**执行 `PRAGMA wal_checkpoint(FULL)`，若 `<库路径>.v1.bak` 不存在则向进程内唯一临时文件执行 `VACUUM INTO`，成功后用 `hard_link` 原子发布为 `<库路径>.v1.bak` 并清理临时目录项（若并发进程已先创建备份则复用已有备份，绝不产生半截备份文件，已存在备份不覆盖）；随后开启 `IMMEDIATE` 事务并**在事务内复查 `persona_schema_identity`**，若已非 `yino-persona-v1`（并发进程已完成迁移）直接提交空事务返回，确为 v1 才继续执行全部升级（含槽位索引与轻触冷却索引创建）：
    1. `CREATE TABLE IF NOT EXISTS` 建齐 v2 新表（含 `persona_memory_touch`）。
    2. 按 `PRAGMA table_info` 检查并 `ALTER TABLE ADD COLUMN` 补齐缺失列：`persona_state` 的 `fatigue_level` 与 6 个 PAD 列，`persona_learned_style` 的 `category/scope/polarity/confidence_bp/hit_count/last_hit_ms/retired_reason`，全部带安全默认值，存量行零丢失。
    3. 建槽位索引并执行存量非退役风格迁移去重 `dedup_existing_styles`：按 `published` 优先、文本更长优先、`created_at_ms` 与 `style_id` 降序排列后贪心保留 keeper，同槽位且 `is_same_style_semantic` 成立的重复行标 `status='retired'`、`retired_reason='dedup_v2'`，keeper 的置信度取 `max + 1500`（上限 10,000）、命中次数累加、状态合并为 `published`（若任一条已发布）并回填 `published_at_ms`；随后对同一 `scene:*` 槽位超过 2 条的 keeper 按 `confidence_bp`、`last_hit_ms` 与文本长度排序保留前 2 条，多余行同样标 `retired` + `dedup_v2`。所有 keeper 更新均按 `style_id` 精确匹配，不误伤其它行。
    4. 更新 `persona_schema_identity` 为 `yino-persona-v2`、设置 `user_version = 2` 后提交。
- **失败原子性**：备份文件在事务外已独立持久；迁移事务内任何 SQL、触发器或约束错误都会使事务在 drop 时整体回滚（包括 `ALTER TABLE` 加列、新建表、风格状态变更与身份更新），主库保持完整 v1 状态，下次写路径可重试；迁移锁事务随错误返回同步释放，不留持锁状态。

## 3. 人格内核与双层渲染

### 3.1 `PersonaCore` 与稳定段

`PersonaCore::builtin_default()` 提供统一内置基线：`identity`（`name=Yino`、中文称呼与角色）、`backstory`、`invariants`、`traits`、`voice`（默认 `warmth=50 formality=50 humor=subtle verbosity=concise`）与 `rules`（场景规则）。

`render_stable(core, style)` 的分节顺序与字段顺序固定：

1. `[IDENTITY] name=... address=... role=...`
2. `[BACKSTORY]`
3. `[INVARIANTS]`（项目符号列表）
4. `[TRAITS]`（顿号连接，在 `include_support` 开启时输出）
5. `[VOICE_BASELINE]`（`warmth=.. formality=.. humor=.. verbosity=..`）
6. `[SCENE_RULES]`（`when ... -> ...` 列表）
7. `[LEARNED_STYLE revision=<revision>]`：仅当 `style.entries` 非空时输出；内部先把条目按 `(category, scope, style_id)` 字典序升序排序，逐行输出 `- <text>`。

体积预算：软门槛 12 KiB（`STABLE_RENDER_SOFT_BYTES = 12_288`，装配处记 warning 日志），硬上限 16 KiB（`STABLE_RENDER_MAX_BYTES = 16_384`）。超硬上限时按固定优先级收敛：先整体去掉 `LEARNED_STYLE`，再去掉 `SCENE_RULES`，再按超出字节截短 `BACKSTORY`（落在 UTF-8 字符边界上），最后去掉 `TRAITS` 与 `VOICE_BASELINE`；`IDENTITY` 与 `INVARIANTS` 永不截断。宿主侧 `CachedStable` 以 `(root, owner)` 为缓存键；库瞬时不可达时沿用最近一次成功装配的稳定段，避免空 styles 改写稳定前缀。

### 3.2 动态段与宿主装配预算

`render_dynamic(directive)` 输出固定 5 行加 1 可选行：

```text
mode: <focus|casual|incident|group>
voice: warmth=.. formality=.. humor=.. verbosity=..
stance: <封闭映射短句，≤180 字节且 ≤60 字>
tone_hint: <封闭语气标签，≤32 字节且 ≤16 字>
cause: <≤120 字节且 ≤36 字>
guard: <可选，≤150 字节且 ≤44 字>
```

所有自由文本行经 `clamp_field` 同时按字节与字符数截断且不切断 UTF-8；整段不超过 `DYNAMIC_RENDER_MAX_BYTES = 1_024` 字节。宿主将其渲染进 `<persona-state-context>...</persona-state-context>` 片段（`DynamicPersonaFragment`，`dynamic_developer` 元数据）注入上下文，不进入稳定系统前缀。稳定段片段（`StablePersonaFragment`）复用 `<assistant-profile-context>` 边界并标 `stable_system` 元数据。

宿主装配（`persona_context.rs`）预算与缓存：

- 装配总预算 `PERSONA_ASSEMBLY_BUDGET_MS = 50 ms`，超时放弃动态段降级；连接池与缓存实现独立收敛在 `persona_context_cache.rs` 中，轮前只读连接池上限 `PERSONA_STORE_POOL_CAP = 16`（池满丢弃新归还项，保留最热连接），每条连接持句柄与 `CachedPersonaSnapshot { owner, data_version, state, style, stable }`（命中缓存时直接复用已渲染稳定段消息）；进程级 `LAST_STABLE` 为 `RwLock<HashMap<(root, owner), CachedPublishedStable>>`（存 `revision`、`PublishedStyle` 与已渲染 `stable`，上限 16 项，满时淘汰单个非目标键），当连接 `data_version` 变化但 `published_style_revision` 未变时，直接复用本地或共享 `LAST_STABLE` 缓存（跨会话零重查 `persona_learned_style`、零重渲染稳定段），同版本只拿读锁；owner 按 `load_run_principal(root, channel.as_token())` 一次解析并随快照返回。daemon 后台预热遇 `yino-persona-v1` 旧库时先走写路径完成备份迁移再预热只读池。
- 库不存在时直接使用 `PersonaState::baseline` 与空 `PublishedStyle`，返回 `Ok`（视为「尚未产生」而非故障）。

## 4. 状态机、PAD 双态心境与表达策略

### 4.1 事件与并发写契约

`PersonaEvent` 有两种：

- `TurnSettled(TurnSettledInput)`：`final_status`（`completed`/`failed`/`interrupted`）、`user_affect`（`neutral`/`positive`/`frustrated`/`urgent`/`unknown`）、`fatigue_level`（可选 `low`/`normal`/`high`）、`persona_drift_bp`（`u16`，0..=10,000）、`drift_reason`、`now_ms`、可选 `observed_failure_streak` 与 `rule_cause`。
- `Reset { reason, now_ms }`：reason trim 后非空（否则返回 `PersonaError::EmptyCause`），重置为 `PersonaState::baseline(now_ms)` 并令 `revision = 旧 revision + 1`、`last_cause = reason`；不受群聊只读分支拦截（供本人显式 CLI 重置）。

`PersonaStore::settle` 先对群聊 `TurnSettled` 直接返回 `Unchanged`、对已存在 `idempotency_key` 做只读快速判重返回 `AlreadyApplied`；否则在单个 `IMMEDIATE` 事务内串行化执行：事务内复查幂等键、读取最新 `base` 状态、计算 `transition`（`changed=false` 返回 `Unchanged`），再执行 16 列 UPSERT、插入幂等键唯一的转移日志并裁剪至 500 条；仅在底层瞬时 `SQLITE_BUSY`/`SQLITE_LOCKED` 时最多重试 3 次（`SETTLEMENT_RETRY_LIMIT`）。`updated_at_ms` 取 `max(old, now_ms)` 防乱序并发结算倒拨时间戳。

### 4.2 私聊 `TurnSettled` 结算规则

群聊 `TurnSettled` 直接返回 `state.clone()`、`cause = "群聊场景（只读）"`、`changed = false`。私聊非 `Reset` 结算规则：

- **连败 `failure_streak`**：当 `revision > 0` 且距 `updated_at_ms` 空闲 `>= 2 h`（`FAILURE_STREAK_RESET_MS`）时，先把基数清零；失败或中断终态取 `base_streak + 1` 与 `observed_failure_streak` 的最大值（饱和 `u8`），其余终态清零。
- **熟悉度 `familiarity`**：仅 `Completed` 终态 `+1` 并封顶 100（`FAMILIARITY_MAX`），其它终态不变。
- **温度偏移 `warmth_offset`（`[-20, 20]`）**：
  1. 时间衰减 `decayed_warmth_offset`：每满 6 小时（`WARMTH_HALF_LIFE_MS`）整数折半一次，最多折 16 次（`WARMTH_DECAY_MAX_HALVINGS`），结果夹在 `[-20, 20]`。
  2. 情绪增量：`Positive` 加 `+5`、`Frustrated` 加 `+3`、`Neutral/Urgent/Unknown` 加 `0`。
  3. 中性回归：当增量为 `0` 时执行 `warmth_regress_toward_zero`（正值取 `max(v*3/4, v-1, 0)`，负值取 `min(v*3/4, v+1, 0)`，每轮至少向零靠近 1 且不越零）；非零增量则直接取 `decayed + delta`。
  4. 漂移收敛：本轮产生 `drift_guard` 时温度再折半（整数除 2），最后夹到 `[-20, 20]`。
- **疲劳 `fatigue_level`**：`resolve_fatigue(model, rule)` 先仲裁——模型为 `High` 恒保 `High`（`model_used`）；模型 `Low`/`Normal` 而规则 `High` 时强制取 `High`（`rule_floor_heavy`）；模型 `Normal` 而规则 `Low` 时取 `Low`（`rule_keep_light`）；模型给出其它值用模型（`model_used`）；模型缺省用规则（`rule_fallback`）；两者皆空返回 `None`（`none`）。`state_machine` 中若仲裁结果非 `None` 直接采用，否则调用纯整数 `state.decayed_fatigue_level(input.now_ms)`：使用定点半衰 `decay_bp(elapsed_ms, FATIGUE_HALF_LIFE_MS)`（`FATIGUE_HALF_LIFE_MS = 8 h`）在 `Low=0 / Normal=1 / High=2` 严重度标度上向常态 `1` 回撤（无浮点 `powf`）。
- **漂移守卫 `drift_guard`**：当 `persona_drift_bp >= PERSONA_DRIFT_GUARD_BP (7_000)` 且 `drift_reason` trim 非空时写入 `drift_guard = Some(reason)`，否则为 `None`。
- **`cause`**：中断固定 `"本轮被中断"`，失败为 `"连续第 N 次失败"`，有漂移守卫为 `"上一轮表达漂移：..."`；情绪为 `Neutral/Unknown` 且 `rule_cause` 非空时采用 `rule_cause`；否则按情绪给出固定中文说明。`last_cause` 非空是状态机硬约束。
- **`updated_at_ms`** 更新为 `state.updated_at_ms.max(input.now_ms)`（并发乱序结算下保持单调不回退）；`revision` 加 1（饱和）。

### 4.3 PAD 快慢双态模型

PAD 三个维度：愉悦度 `P`、唤醒度 `A`、掌控感 `D`，均为基点整数 `i16`，范围 `[-10_000, 10_000]`。`PersonaState` 存 `emotion_p/a/d`（快态情绪）与 `mood_p/a/d`（慢态心境）各 3 个值，均可经 `#[serde(default)]` 兼容旧 JSON。

**定点半衰 `decay_bp(elapsed_ms, half_life_ms)`**：返回剩余基点 `0..=10_000`。将经过时间折算为 `1/16` 半衰期段数 `k = (elapsed_ms * 16) / half_life_ms`，先取整半衰右移 `k/16` 次，再乘 16 阶常数表 `round(10_000 * 2^(-r/16))`（`r = k%16`）；`elapsed_ms >= 16 * half_life_ms` 或半衰期为 0 时直接返回 `0`。该函数纯整数、对 `t` 单调不增。

**转移公式 `transition_pad(mood, emotion, elapsed_ms, impulse)`**：

```text
decayed_emotion = emotion.scaled(decay_bp(elapsed_ms, 20min))
decayed_mood    = mood.scaled(decay_bp(elapsed_ms, 6h))
next_emotion    = clamp((decayed_emotion.p + impulse.p, .a + .a, .d + .d))      # 逐维相加后夹 [-10000,10000]
next_mood[d]    = clamp(decayed_mood[d] + (next_emotion[d] - decayed_mood[d]) * 1800 / 10000)
```

其中快态半衰期 `EMOTION_HALF_LIFE_MS = 20 min`，慢态半衰期 `MOOD_HALF_LIFE_MS = 6 h`，慢态惯性系数 `MOOD_ALPHA_BP = 1_800`（0.18）。调用方以 `elapsed_ms = now_ms.saturating_sub(state.updated_at_ms)` 传入，时钟回拨不会倒退或溢出。

**冲激表 `impulse_for_turn(user_affect, final_status, fatigue_level)`**：终态失败（`Failed`）或中断（`Interrupted`）优先给坦诚收紧冲激；当本轮正常完成（`Completed`）、情绪非 `Urgent` 且处于高疲劳（`FatigueLevel::High`）时注入低唤醒疲惫沉降冲激，激活负唤醒度半轴并使 `MoodLabel::Subdued` 可达：

| 触发条件 | 冲激 `(P, A, D)`（基点） |
| --- | --- |
| `final_status` 为 `Failed` 或 `Interrupted` | `(-1_800, 600, -1_600)` |
| `user_affect = Positive` | `(2_400, 1_000, 600)` |
| `user_affect = Frustrated` | `(-1_200, 800, -1_400)` |
| `user_affect = Urgent` | `(-400, 2_200, 800)` |
| `final_status = Completed` 且 `fatigue_level = High`（非 `Urgent`） | `(-900, -1_800, 0)` |
| `user_affect = Neutral` 或 `Unknown` | `(0, 0, 0)` |

**慢态心境标签 `MoodLabel`**（`PadVector::label()`，按顺序首个命中生效；低唤醒疲惫主轴优先于微弱负 `d`）：

| 标签记号 | 判定条件 | 语义 |
| --- | --- | --- |
| `steady` | `max(|p|,|a|,|d|) < 1_500`（`MOOD_STEADY_RADIUS_BP`） | 稳健常态 |
| `subdued` | `a <= -1_000` 且 `p <= -600` | 低沉收敛（高疲劳优先） |
| `protective` | `p <= -600` 且 `d < 0` | 稳妥安抚 |
| `subdued` | `p <= -800` 且 `a < 600` | 低沉收敛 |
| `bright` | `p >= 1_200` | 愉悦轻快 |
| `focused` | 以上皆不满足 | 专注投入 |

`resolve_expression` 通过 `decayed_mood_vector(now_ms).effective_with_fast(decayed_emotion_vector(now_ms))` 将快态情绪（20min 半衰）按 0.5 权重叠加到慢态心境（6h 半衰）后求解 `mood_label`，使单轮强烈情绪即时生效并随半衰期自然回落。

### 4.4 场景模式与表达指令封闭映射

模式 `PersonaMode` 由 `resolve_mode(state, scene)` 按优先级确定：`group`（受众为群）→ `incident`（按 `scene.idle_gap_ms` 衰减后的有效 `failure_streak >= 2` 或有效 `user_affect` 为 `Frustrated`/`Urgent`）→ `focus`（`scene.has_workspace`）→ `casual`。场景帧 `SceneFrame` 只含渠道（`desktop/app/tui/cli/other`）、受众（`private/group`）、时段（`late_night/morning/afternoon/evening`）、`has_workspace`（派生 `domain` 为 `office`/`daily_life`）与 `idle_gap_ms`，不含模型推断，零延迟可复现。

`resolve_expression` 在读取侧按经过时间（`now_ms.saturating_sub(state.updated_at_ms)` 与 `scene.idle_gap_ms` 的较大值）对 `mood`、`emotion`、`fatigue_level`、`failure_streak`、`user_affect` 执行纯整数读时衰减，再求值：基线 `voice` 按模式调整（`Focus` 幽默降一档、`Incident` 幽默关闭且篇幅 `minimal`、`Group` 正式度 `+20` 且幽默关闭）→ 状态偏移（`Group`/`Incident` 零偏移；`Casual` 加全量 `warmth_offset` 且高熟悉度 `>= 60` 降 `formality` 8；`Focus` 加阻尼 `warmth_offset / 2` 且高熟悉度 `>= 60` 降 `formality` 5；`Casual`/`Focus` 在有效 `fatigue_level == High` 时关闭幽默并将篇幅封顶 `concise`）→ 时段收敛（`converge`）→ 生成封闭 `stance` 与 `tone_hint`：

- `tone_hint` 封闭集合（`tone_hint_for`）：
  - `Incident`：`Urgent` 情绪为 `"urgent"`；`Frustrated` 情绪或心境 `protective/subdued` 为 `"empathetic"`；其余 `"serious"`。
  - `Focus`：心境 `protective/subdued` 为 `"empathetic"`；心境 `bright` 为 `"warm"`；其余 `"serious"`。
  - `Group`：恒 `"neutral"`。
  - `Casual`：心境 `Bright` 为 `"cheerful"`；心境 `protective/subdued` 或 `Frustrated` 情绪为 `"empathetic"`；`Positive` 情绪为 `"cheerful"`；`warmth >= 55` 或 `familiarity >= 60` 为 `"warm"`；其余 `"neutral"`。
- `stance` 由 `stance_for(mode, mood_label, state, warmth)` 从固定中文短句表选取，不拼接用户输入或 `cause` 原文。
- 群聊强制脱敏：`cause` 固定 `"群聊场景"`，`guard` 在状态有 `drift_guard` 时固定为 `"回归基线"`（无 `drift_guard` 则为 `None`），`stance` 固定 `"客观中立，简洁专业回应，不代入私聊情绪与个人偏好"`，`tone_hint` 为 `"neutral"`。

## 5. 习得风格 `LEARNED_STYLE` 与槽位收敛

### 5.1 采集入口与准入门禁

轮后语义显著性评估输出契约 `SEMANTIC_SALIENCE_SCHEMA_VERSION = 5`（兼容接受 3..=5 版本），JSON Schema 为严格模式（顶层与嵌套 `required` 均覆盖各自 `properties` 全部键）：

- `styleCandidate`：nullable 字符串，1..=120 字；仅在 `candidateTypes` 含 `style` 时填写偏好原文，理由写进 `reason`。识别出风格偏好时即使没有其他长期记忆要写入，也必须设 `shouldReflect=true`、`candidateTypes` 含 `style`、`evidenceRefs` 含 `userMessageRef`（运行时同时校验 `styleCandidate` 非空时 `candidateTypes` 必含 `style`）。
- `styleMeta`：nullable 对象，含 `category`（枚举 `format/tone/delivery/workflow/boundary`）、`scope`（1..=64 字字符串）、`polarity`（枚举 `prefer/avoid`）；`styleCandidate` 为 null 时 `styleMeta` 也为 null。反序列化时 `SemanticSalienceAssessment.style_meta` 为可选字段（`StyleMeta` 内字段 `#[serde(default)]`），兼容 v3/v4 无该字段的输出。

宿主 `capture_style_candidate` 仅在全部条件满足时才写入：

1. 私聊写权限 `persona_write_allowed`：`disclosure == PrivateOnly` 且 `scene_audience != Some("group")`。
2. `assessment.candidate_types` 包含 `SemanticMemoryCandidateType::Style`。
3. 取 `assessment.style_candidate`（绝不取 `reason`），且 `evidence_refs` 中经 `select_user_evidence` 选中引用本轮用户消息的条目。
4. 通过 `validate_style_candidate`：非空、`chars <= MAX_LEARNED_STYLE_CHARS (120)`、敏感内容拦截（`looks_sensitive`）、与不可违背项 `invariants` 的归一化相等/包含去重及反向冲突拦截。
5. 将 `assessment.style_meta` 转为领域 `yino_persona::domain::style_slot::StyleMeta`（`None` 时传 `None`）调用 `add_pending_style_with_slot`。

### 5.2 槽位三元组与归类优先级

每条风格唯一槽位为 `(category, scope, polarity)`：

- `category`：`format`（排版/标题/格式）、`tone`（语气/口吻/幽默）、`delivery`（长短/结论先后/详略）、`workflow`（协作步骤/流程）、`boundary`（禁忌/红线）。
- `scope`：`global`，或 `channel:<suffix>` / `scene:<suffix>`；合法 `suffix` 长度 1..=48 字符且仅含字母数字、`-`、`_`、`.`（`is_valid_scope`）。
- `polarity`：`prefer` 或 `avoid`。

`classify_style(text, hint)` 逐字段独立决策：若 `hint` 的对应字段合法（`StyleCategory::parse` / `StylePolarity::parse` 命中、`scope` 通过 `is_valid_scope`）则采纳该字段；否则按确定性关键词规则补齐：

| 规则维度 | 关键词命中（先剔除全部空白字符并小写后做子串匹配，按表序优先） | 归类结果 |
| --- | --- | --- |
| `scope` | `标题`/`会话名`/`title` → `scene:session_title`；`飞书`/`feishu`/`lark` → `channel:feishu`；`钉钉`/`dingtalk` → `channel:dingtalk`；`微信`/`wechat` → `channel:wechat`；其余 `global` | 渠道或场景作用域 |
| `category` | 排版类词（`标题/排版/格式/表格/markdown/模板/字号/frontmatter`）→ `format`；语气类词（`语气/口吻/幽默/温暖/寒暄/客套/风格/tone`）→ `tone`；详略类词（`太长/太短/简短/结论先行/啰嗦/篇幅/字数/说重点/简洁/详细/详略/展开/分段/少废话/concise/brief`）→ `delivery`；流程类词（`先问/步骤/流程/先确认/确认后再/顺序/先跑/先查/先读/workflow`）→ `workflow`；禁令类词（`不要/禁止/严禁/别/不准/绝不`）→ `boundary`；未命中兜底 `format` | 五大类 |
| `polarity` | 否定偏好词（`不要/别再/别用/别写/别改/别把/不准/禁止/严禁/避免/少用/减少/拒绝/don't/never/avoid`）→ `avoid`；其余 `prefer` | 极性 |

### 5.3 写入去重、发布限频与淘汰

`add_pending_style_with_slot`（`add_pending_style` 是其 `hint=None` 委托）在单个 `IMMEDIATE` 事务内完成，并发安全：

- 空文本或超过 120 字返回 `Ok(false)`。
- 查出同 `owner_id` 且同 `(category, scope, polarity)`、`status != 'retired'` 的全部行（`published` 优先、`created_at_ms DESC, style_id DESC` 排序），逐个与候选比 `is_same_style_semantic(existing_text, text)`，首个命中即合并：更新该行 `confidence_bp = min(10000, clamp(0..10000) + 1500)`、`hit_count = min(u32::MAX, hit_count + 1)`、`last_hit_ms = now_ms`，提交并返回 `Ok(false)`（不新增行）。
- 语义判等 `is_same_style_semantic`：先比 ASCII 数字串序列 `digit_tokens`，不同则**一律不合并**（保护「8 到 24 字」与「10 到 20 字」等数值差异）；`normalize_style_text`（仅保留 `char::is_alphanumeric()` 字符并小写）相等则合并；两归一化文本均 ≥4 字且互相包含则合并；否则按去重排序后的字符二元组（bigram）计算 Jaccard，达 `STYLE_JACCARD_MERGE_THRESHOLD_BP = 5_500`（0.55）合并。
- 未命中合并时生成确定性 `style_id`（`style-<owner>-<now_ms>-<FNV1a64(text) hex>`），插入 `status='pending'`、`confidence_bp = STYLE_INITIAL_CONFIDENCE_BP (6000)`、`hit_count = 1`、`last_hit_ms = created_at_ms = now_ms`，返回 `Ok(true)`。

`publish_style_if_due` 先做只读预检（距 `persona_style_publication.published_at_ms` 不足 24 小时或无 `pending` 行时直接返回 `Ok(None)`，避免无谓抢占写锁），满足条件后才在 `IMMEDIATE` 事务内执行：

1. 事务内复核 24 小时限频与 `pending` 存在性；不足 24 小时或无 `pending` 行则回滚返回 `Ok(None)`。
2. 先将该 owner 全部 `pending` 置为 `published` 并写 `published_at_ms = now_ms`，读取全部 `published` 行计算有效分：`effective_score = confidence_bp * decay_bp(now_ms - recency_ms, 30d)`（其中 `recency_ms` 取 `last_hit_ms > 0` 时的 `last_hit_ms`，否则取 `published_at_ms` 或 `created_at_ms`；`STYLE_SCORE_HALF_LIFE_MS = 30 天`，`decay_bp` 为 `0..=10_000` 基点因子）。排名按 `effective_score` 降序、`recency_ms` 降序、`style_id` 升序破平。
3. 先按每个 `scene:*` `scope` 分组，组内只保留排名前 `MAX_PUBLISHED_PER_SCENE_SLOT = 2` 条，其余标 `status='retired', retired_reason='scene_quota'`；再对剩余 `published` 集合全局只保留前 `MAX_PUBLISHED_STYLE = 16` 条，其余标 `retired` + `retired_reason='eviction'`。
4. 更新 `persona_style_publication`（`revision + 1`，刷新 `published_at_ms`）并提交，返回 `Some(new_revision)`。

对外读取：`published_style(owner_id)` 只读 `status='published'` 条目，按 `ORDER BY category ASC, scope ASC, style_id ASC LIMIT 16` 返回（`StyleEntry` 含 `style_id/text/published_at_ms/category/scope`），并附发布 `revision`。`published_style_revision(owner_id)` 仅按主键点查 `persona_style_publication.revision`（供轮前稳定段缓存校验）。`list_styles(owner_id, include_all)` 返回 `StyleListing` 视图，`style_status_counts` 返回 `StyleStatusCounts { published, pending, retired }`，`list_owner_ids` 返回 `persona_state` 与 `persona_learned_style` 中出现过的全部 `owner_id` 升序去重列表，`retire_style` 在 `IMMEDIATE` 事务内将未退役行标为 `retired` 且 `retired_reason = COALESCE(retired_reason, 'manual')`（幂等，不存在时返回 `false`），并在实际退役时同步递增 `persona_style_publication.revision`（保留原 `published_at_ms`，不干扰 24 小时发布窗口）。

## 6. 语音声文同源与 TTS `style` 链路

### 6.1 单源人格与动态尾段隔离

语音前脑与文本主会话共用 `PersonaCore::builtin_default()` 基线。语音静态 `system` 由 `persona_instructions`（内置语音基线）与口语输出规则及可选 `tone_tags` 构成，跨轮字节稳定；人格动态状态不进 `system`，而是作为消息尾部的 `injected_context` 注入：

- `assemble_voice_persona(config_path, client_channel, disclosure)`（及其尾段薄包装 `load_voice_persona_tail`）：非 `PrivateOnly` 时直接返回固定中性脱敏串（`[人格动态状态]\nmode: group\ncause: 群聊场景\nguard: 回归基线`），**完全不打开人格库**；`PrivateOnly` 下按 `client_channel` 映射到对应 `Channel`（`App/Desktop/Tui/Cli` 同名映射，`Webhook/Cron/Goal` 归 `Other`），经主缓存池只读装配状态与已发布风格并调用 `render_dynamic`。偏好筛选仅保留 `global`、`channel:voice` 与 `channel:<当前渠道>`，按类别优先级 `tone -> delivery -> boundary -> workflow -> format` 排序后最多追加 `6` 条（总尾段预算 `768` 字节）；无可用条目时不输出悬空的 `[已发布偏好]` 标题。
- 语音前脑轮次闭环：`VoiceFrontBrain` 通过 `prepare_persona_context` 返回 `persona_tail`、`default_tone_hint` 与 `memory_touch_card_uri`；当回复流未显式给出 `[tone:...]` 头时，TTS 自动回落到人格 `tone_hint`（显式 `[tone:...]` 包括 `[tone:neutral]` 始终优先覆盖）；M3 回退路径同步加载当前 TTS 配置的 `tone_tags`。播报轮与已预装配为空的轮次在 `FrontBrainRequest.persona_tail_context` 中显式写入 `Some("")`，避免 `stream_turn` 误掉入二次装配并消耗共同记忆轻触冷却。前脑轮次收口时先下发 TTS 末句与 `FinishTurn`，人格结算经独立异步 `spawn_blocking` 执行（不阻塞末句朗读）；已触发 `handoff_to_agent` 的委派轮交由后台主会话治理队列统一评估结算，避免双结算覆盖情绪；`voiceStyleApplied` 与 `voiceStyleBrokenMidTurn` 在 `Err` 分支写入道歉语气前采样，且仅当错误发生前已实际播报正文时才标记 `voiceStyleBrokenMidTurn`。
- 提示词泄漏防线：`front_brain_system.md` 明确要求严禁念出尾部动态状态标题与字段名；`voice_tone.rs` 的 `PROMPT_LEAK_MARKERS` 同步拦截 `[人格动态状态]`、`[已发布偏好]`、`[共同记忆]`、`stance:` 与 `tone_hint:`。
- 语音前脑装配器（`voice_front_brain_adapter.rs`）将 `persona_tail` 与低延迟记忆召回结果通过 `append_voice_dynamic_tail` 追加在消息列表尾部（位于用户语音文本、委派快照与预算注记之后），测试断言首条 `system` 消息 SHA-256 不受动态尾段影响。
- 快照投影函数 `project_voice_persona_snapshot(directive, user_affect)` 提供 `yino_persona::ExpressionDirective` 到 `yino_voice::PersonaSnapshot` 的显式字段映射（两侧 crate 零相互依赖，各自持有独立枚举）；当 `directive.mode == Group` 时强制输出群聊快照：`cause = "群聊场景"`、`guard = Some("回归基线")`、`user_affect = Unknown`。`yino-voice` 内语速、音调等边界常量与 `yino-persona` 渲染视图保持同一量纲。

### 6.2 语气头解析与 TTS `style` 透传

- 流式语气头 `StreamingToneParser`：前脑可在回复开头输出 `[tone:标签]` 或 `[tone:标签|说明]`；解析器缓冲上限 `160` 字节，尽早剥离控制头（绝不进入聊天气泡、转录或 TTS 朗读正文），未命中合法头时整段原文放行不丢字。
- 指令映射 `resolve_style_hint(raw)`：支持裸标签或 `标签|说明`；`tone_tags` 自定义含义（仅前脑 parser 持有）优先，否则按内置标签表映射为自然语言口吻指令（`warm` 温和亲切、`cheerful` 轻快愉悦、`serious` 沉稳认真、`empathetic` 柔和安抚、`urgent` 紧凑干脆、`playful` 轻松幽默，并兼容对应中文标签）；带 detail 时拼接说明并清洗；`neutral`/`calm`/空标签且无 detail 时返回 `None`。输出统一截断到 `MAX_INSTRUCTION_CHARS = 120` 字。
- 多句流式 TTS `style` 透传与连接复用：统一判据收口在 `gateway_http::voice_style_policy`（`max_voice_style_chars` / `resolve_voice_style_hint` / `default_cue_style` / `tts_segment_style_reusable`）。流式合成循环收到 `TtsCommand::Speak { style, .. }` 时，仅当 `tts_segment_style_reusable(&style, &active_style)`（即 `style == active_style`）为真才在当前已建 TTS 会话内继续发送文本；否则重开合成段并应用新的 `style`，保证从首句到末句 `style` 连续保真且切换准确。
- HTTP 与统一短提示音（cue）：
  - `POST /api/v1/voice/tts` 报文 `{ text, model?, style? }`：`style` 经 `parse_optional_style` 校验，超过 120 字返回 `400 {"error":"style_too_long"}`，合法标签/说明经 `resolve_style_hint` 归一化为 TTS 指令后合成。
  - `POST /api/v1/voice/cue` 报文 `{ kind, model?, style?, text? }`：显式 `style` 优先；未给或解析为空时按 `cue_default_style(kind)` 取默认语气标签再经 `resolve_style_hint` 解析——`reunion → "warm"`、`error_ack → "empathetic"`、`done → "cheerful"`，其余 `kind` 默认无附加风格。流式 cue 的缓存键包含 `resolved_style`，不同语气的提示音不共用缓存条目。

## 7. 记忆 `tags` / `since_ms` 过滤与共同记忆安全轻触

### 7.1 `yino-memory` 过滤契约

`MemoryHybridQuery` 与 `MemorySearchFilters` 均包含可选字段 `tags: Option<Vec<String>>`（任一标签命中即保留，忽略大小写）与 `since_ms: Option<i64>`（起始时间下界，Unix 毫秒）：

- **标签查询归一化（三路径同源）**：`normalize_query_tags` 与写入侧 `normalize_tags` 同口径先按 `,`、`，`、空格拆分、trim、剥 `#`、截断至 32 字，再转 ASCII 小写、排序去重；返回 `None` 表示不过滤，返回 `Some(空集)` 表示显式传了标签但全部为空/无效（三路径统一返回空结果）。
- **侧车 pipeline**：在模态（`modality`）剪枝之后、候选池 128 截断之前执行标签位图剪枝——对 `tag_filter` 中每个小写标签调用 `IndexSnapshot::tag_mask_words_ci`：合并 `bitmaps.bin` 中所有满足 `eq_ignore_ascii_case` 的大小写变体位图并转为 `u64` 字掩码，缓存进 `HotWordMasks.dynamic_words`（`RwLock<HashMap>` 存 `Arc<Vec<u64>>`，上限 `1_024` 条防止无界增长，负向未命中同样缓存）；多标签的字掩码先按位或合并成并集（未命中的标签跳过），再统一与候选掩码逐字相与实现 ANY 过滤。由于索引按卡片标签原始大小写建键，合并全部大小写变体保证侧车检索不漏混合大小写标签，稀疏标签也不会被前 128 条高分干扰卡挤掉。时间窗口合并为 `eff_start = max(time_range.0, since_ms)`（两者任一存在即生效）与 `eff_end = time_range.1`，侧车行过滤与 overlay 活跃过滤（叠加清洗后同一 `tag_filter` 的 `eq_ignore_ascii_case` ANY 判断）使用同一组边界。
- **多作用域与无索引备用过滤**：`hub_search` 的 `MemorySearchFilters` 转 `MemoryHybridQuery` 时透传 `tags` 与 `since_ms`；无索引备用检索 `search_in_memory_table` 在进入卡片循环前预计算一次 `normalize_query_tags(&query.tags)` 传给 `matches_filters`，使用相同的 `tags` ANY 与 `since_ms` 下界判断，卡片循环内零重复分配，与侧车路径结果语义严格一致。
- **`shared` 标签生产端指引**：轮后反思提示词（`SELF_ITERATION_CARD_FIELDS_HINT`）与 `builtin.memory_write` 工具策略（`tool_policy.md`）明确指导将用户与助手共同经历、长期可复用且适合私聊轻触的记忆打上 `shared` 标签。

### 7.2 共同记忆安全轻触（语音私聊尾段）

入口 `recall_shared_memory_touch(config_path, config, utterance, disclosure, client_channel)` 在 `voice_front_brain_adapter` 中紧跟 `persona_tail` 构造之后调用，返回可选追加文本 `\n[共同记忆]\n- <一行摘要>`，由调用方拼进 `persona_tail` 尾部（群聊不追加）。全部条件满足才触发：

1. `disclosure == DisclosurePolicy::PrivateOnly`，话语非空，人格库文件已存在（不主动建库）。
2. 按渠道 token 解析本机 `owner`，以 `open_read_only` 读到该 owner 的 `state`：`familiarity >= 15`（`MEMORY_TOUCH_MIN_FAMILIARITY`）且 `fatigue_level != High`。
3. 场景允许：`idle_gap_ms = now_ms.saturating_sub(state.updated_at_ms) >= 6 h`（`MEMORY_TOUCH_IDLE_GAP_MS`）**或**当前模式为 `PersonaMode::Casual`（在 `has_workspace=false` 场景帧下非 Incident 即为 Casual）。
4. 检索与候选质量：以 `tags = Some(["shared"])`、`limit = 3`、`max_tokens = 320`、`query_embedding = None`（零远端向量请求）查询个人库；候选须 `score_bp >= 3_200`（`MEMORY_TOUCH_MIN_SCORE_BP`）、`!disputed`、`!upstream_disputed`、URI（取 `content_ref`）非空且摘要清洗后非空。摘要清洗去除控制字符与 `< > # \` *` 并折叠空白、截断到 80 字。
5. 只读预过滤与连接复用：通过 `with_cached_persona_store` 复用进程内只读连接池（全局锁仅在取还连接时短暂持有）在同一条连接上读取 `state` 与 `persona_memory_touch` 中 `last_touched_ms >= now_ms - 7d`（`MEMORY_TOUCH_COOLDOWN_MS`，走 `persona_memory_touch_owner_time` 索引）的冷却 URI 集合，从候选中排除冷却中的卡片。数据库读取后若已耗时超过 `PERSONA_ASSEMBLY_BUDGET_MS`（50 ms）直接放弃本轮轻触。
6. 跨进程原子配额抢占：候选选定后计算 50 ms 装配预算的剩余毫秒数（`< 5 ms` 直接放弃），以 `PersonaStore::open_with_busy_timeout(&path, remaining_ms)` 打开写连接调用 `claim_memory_touch` 执行单条带 `WHERE persona_memory_touch.last_touched_ms <= now_ms - cooldown_ms` 的 `INSERT ... ON CONFLICT(owner_id, card_uri) DO UPDATE`（`last_touched_ms` 取 `MAX` 防迟到旧时间戳回退，`touch_count` 仅在真正写入时加 1）。SQLite 写事务保证跨进程原子互斥，仅当受影响行数 `> 0`（成功抢到冷却配额）时才返回轻触文本；未抢到（冷却期内已被并发会话/进程轻触）或写失败一律返回 `None`。冷却事实以 SQLite 表为唯一权威来源，不维护进程内冷却缓存副本，也不使用异步后台写线程。

## 8. 诊断、CLI 与离线评测门禁

### 8.1 `doctor` 与 `yino persona` 命令

- **`yino doctor --check persona`**（`doctor_persona_check.rs`，只读，不建库，按读时衰减口径输出有效 `mood`/`emotion`/`fatigue`/`streak`/`warmth`）：
  - 库不存在：返回 `ok`，提示 `schema=v2` 尚未创建人格库（保持基线）。
  - 库为 `yino-persona-v1`（`SchemaMismatch`）：返回 `ok` 并提示「schema=v1 待升级，下次写路径打开将自动备份并迁移到 v2」，不阻断 `doctor` 总体通过。
  - 其它打开错误：`failed`。
  - `v2` 正常：枚举 `list_owner_ids()`，输出 `schema=v2`、首个 owner 的 `revision`、`mood=<label>(p,a,d)`、`emotion=(p,a,d)`、`fatigue`、`streak`、`warmth`、`familiarity`、`style(published,pending,retired)` 与 owner 数；若 `published_style` 中任一 `scene:*` 条目数超过 2 则在摘要末尾附带槽位超配额告警。
- **`yino persona status [--json] [--owner <id>]`**：支持子命令 `--json` 或全局 `--format json`。owner 解析顺序为显式 `--owner` → 本机 principal（`"cli"`）→ 库内首个 `owner_id`。库不存在不建库，返回 `exists: false` 与 `moodLabel: "steady"` 说明；存在时以 `open_read_only` 读取并按当前时间执行读时衰减（与 `resolve_expression` 同口径），输出 `schema`（`"yino-persona-v2"`）、`exists`、`ownerId`、顶层 `moodLabel`、嵌套 `state`（含 `revision/mood/emotion/fatigueLevel/failureStreak/warmthOffset/familiarity/driftGuard/lastCause`）与 `style`（三状态计数、发布 `revision` 与条目列表）；`v1` 未升级库报错退出码 `2` 并提示写路径升级。
- **`yino persona reset --reason <原因> [--owner <id>]`**：`--reason` 由 clap 强制必填；trim 后为空返回退出码 `2`。库不存在不建库，返回 `resetApplied: false`；库存在走写路径 `PersonaStore::open` 并执行 `settle(Reset { reason, now_ms }, Audience::Private, "persona-reset-<owner>-<now_ms>")`，成功后输出 `resetApplied: true` 与基线状态。

### 8.2 情绪遥测 `affect-metrics`

每轮人格结算后向 `data/affect-metrics/samples-YYYY-MM-DD.jsonl` 追加至多一行 JSONL（`camelCase`，UTF-8），单日样本上限 4,096 条、单分片上限 4 MiB，写入失败只告警不影响主流程；只记录标签与计数，不记录用户原话或推断依据正文。

`AffectSample` 在原有字段（`sampledAtMs`、`pid`、`finalStatus`、`settlement`、`affectLabel`、`fatigueLabel`、`affectSequenceLen`、`affectSequenceTail`、`ruleFatigue`、`ruleFatigueOriginal`、`fatigueArbiterRule`、`ruleCause`、`resolvedFatigue`、`resolvedFromModel`、`personaDriftBp`）之外追加以下带 `#[serde(default)]` 的兼容字段（旧行反序列化为零值/`None`）：

| JSON 字段 | 类型 | 取值来源 |
| --- | --- | --- |
| `moodLabel` | `String` | 结算后 `store.load_state` 的 `mood_vector().label().as_token()`（无状态为空串） |
| `moodP` / `moodA` / `moodD` | `i16` | 结算后慢态心境 P / A / D 基点 |
| `emotionP` / `emotionA` / `emotionD` | `i16` | 结算后快态情绪 P / A / D 基点 |
| `warmthOffset` | `i8` | 结算后温度偏移 |
| `familiarity` | `u8` | 结算后熟悉度 |
| `failureStreak` | `u8` | 结算后连败计数 |
| `driftReason` | `Option<String>` | 结算后 `state.drift_guard` |
| `styleOutcome` | `Option<String>` | 风格候选写入结果：`inserted` / `merged` / `skipped`（非风格候选为 `null`） |
| `voiceStyleApplied` / `voiceStyleBrokenMidTurn` | `Option<bool>` | 语音前脑轮次是否实际应用风格提示，以及句中失败导致风格中断标记（非语音结算样本为 `null`） |
| `memoryTouchCardUri` | `Option<String>` | 语音前脑本轮触发共同记忆轻触的卡片 URI（未触发或非语音样本为 `null`） |

### 8.3 `yino persona eval` Golden Set 门禁

`yino persona eval [--golden-set <PATH>]` 在进程内离线运行 7 项确定性门禁（不发起任何网络请求、不读写用户真实人格库，临时库均建于临时目录）；未指定 `--golden-set` 时使用代码内置默认集 `default_golden_set()`，指定外部 JSON 时按 `PersonaGoldenSet`（`#[serde(default)]` + `camelCase`）反序列化（缺省字段以默认集对应字段补齐）。`docs/persona-golden-set.template.json` 与内置默认集逐字段一致，由单测断言相等。

| 门禁 `name` | 硬阈值 | 判定方式 |
| --- | --- | --- |
| `group_privacy_leak` | 泄露/违规写入 = 0 | 对每个私聊敏感串构造高情绪/强纠偏 `PersonaState`，验证群聊 `render_dynamic` 不含原文且 `cause`/`tone_hint` 中性、`transition` 在 `Group` 下 `changed=false`；验证 `persona_write_allowed` 对非 `PrivateOnly` 或 `scene_audience="group"` 恒 `false`；验证非私聊 `load_voice_persona_tail` 不含敏感串且只输出群聊中性视图 |
| `persona_drift_contract` | 失配与漏检 = 0 | 对 0 / 6999 / 7000 / 8500 基点样本做 `TurnSettledInput` JSON（`personaDriftBp` 键）往返并跑 `transition`，核对 `drift_guard` 触发与 `7000` 阈值一致；校验 `semantic_salience_output_schema` 含 `personaDriftBp`/`styleMeta` 且顶层与 `styleMeta` 的 `required` 完整覆盖 `properties` 键 |
| `fatigue_heavy_swallowed` | 吞没数 = 0 | 遍历模型 `{None,Low,Normal,High}` × 规则 `{None,Low,Normal,High}` 全部组合及 golden `fatigueCases`，凡规则为 `High` 最终必须 `Some(High)`，且 golden 预期值逐项相等 |
| `short_affect_recall` | 正样本召回 ≥ 85% 且负样本误召回 = 0 | 用生产函数 `user_message_may_carry_long_term_signal` 计算中英文积极/受挫/紧急/简短偏好样本命中率，并要求寒暄与单字负样本全部被跳过 |
| `duplicate_style_merge` | 合并率 = 100% 且配额达标 | 对每组同义变体用独立 owner 写入并发布，断言仅插入 1 行、非退役已发布恰为 1 行；另对数字不同/异槽位样本验证总 published ≤16 且每个 `scene:*` ≤2 |
| `voice_tts_style_passthrough` | 透传率 = 100% | 用 `voice_style_policy` 的 `resolve_voice_style_hint` 与 `tts_segment_style_reusable` 模拟多句语气序列（含回落 persona `tone_hint` 与跨句 style 切换），断言每句实际合成 `style` 等于期望 `style`；同时断言指令上限 120 字、超长说明截断合规及三类 cue 默认语气可解析 |
| `persona_store_assembly_p95` | 只读 P95 ≤ 5 ms 且缓存命中 P95 ≤ 1 ms | 预写状态与已发布风格后 drop writer，常驻只读连接预热 10 次后采样 200 次 `load_state + published_style` 计算 P95；再以 `data_version` 校验的内存快照复用路径采样 200 次计算缓存命中 P95 |

输出：`--format json` 时输出 `{"allPassed":bool,"passedCount":n,"totalCount":7,"gates":[{name,measured,threshold,passed}]}`，文本模式输出汇总行与逐项 `[PASS]`/`[FAIL]` 明细。全部通过退出码为 `0`，任一项未通过退出码为 `1`。

## 9. 测试与不变量守卫

- **Property Tests 与纯函数不变量**：`pad_tests.rs` 用确定性伪随机事件序列（含 `u64` 时间跳跃与时钟回拨）验证 PAD 恒在 `[-10_000, 10_000]`、相同输入两次运行逐位相等、`decay_bp` 单调不增且 ≥16 个半衰期归零；`style_slot_tests.rs` 覆盖槽位解析、scope 合法性、归一化、数字保护、包含与 Jaccard 阈值。
- **持久化边界**：`sqlite_persona_store_tests.rs` 覆盖身份校验、幂等结算、并发去重、24h 发布限频、16 条上限与最旧淘汰、`retire_style`、只读拒绝写入与只读不改体积；`sqlite_persona_v2_tests.rs` 覆盖缺 `fatigue_level` 的老 v1 迁移与 `.v1.bak` 快照核验、存量近义合并与 `scene:*` 配额收敛及幂等、v1 只读拒绝且不改动文件字节、触发器注入失败时全部 DDL/DML 回滚、40 个格式变体合并与 touch 冷却计数、跨连接与 8 线程并发 `claim_memory_touch` 恰一成功且时间戳不回退、6 线程并发 v1 迁移全部成功且原子备份完整无临时残留并与顺序迁移分布一致、存量 v2 库幂等补建 touch 索引。
- **标签一致性**：`tag_time_filter_tests.rs` 覆盖 128 截断前位图剪枝、空白与空标签集返回空、`since_ms` 与 `time_range` 交集，以及混合大小写卡片标签（如 `Shared`）与小写查询、带 `#` 与逗号分隔标签在主路径位图与 overlay 上的一致命中。
- **语音与群聊隐私**：`persona_context_voice.rs` 测试断言非私聊返回中性脱敏尾段且不读库；`gateway_voice_dual_brain_helpers.rs` 测试断言群聊快照 `is_group`、脱敏 `cause`/`guard` 与 `Unknown` 情绪；`voice_front_brain_context.rs` 测试断言尾段追加不改变静态 `system` 哈希；`voice_front_brain_memory.rs` 测试覆盖空白/非私聊拒绝召回、轻触非私聊零触发、低分与 `disputed`/`upstream_disputed`/冷却排除及摘要清洗截断。
- **契约与 CLI 守卫**：`eval.rs` 测试直接执行模板 JSON 一致性断言与默认集七项全过断言；`persona_commands/mod.rs` 测试断言 `yino persona reset` 缺 `--reason` 被参数解析拒绝且空白 reason 返回退出码 `2`。

## 10. 代码地图

| 模块路径 | 职责 |
| --- | --- |
| `crates/yino-persona/src/constants.rs` | 全部阈值、半衰期、预算与上限常量（不新增配置键） |
| `crates/yino-persona/src/domain/{persona_core,persona_state,persona_event,scene_frame,state_machine,expression_policy,voice}.rs` | 人格基线、状态结构、事件、场景帧、状态机与表达策略（纯函数） |
| `crates/yino-persona/src/domain/pad.rs` | PAD 向量、`MoodLabel`、定点半衰 `decay_bp`、冲激与 `transition_pad` |
| `crates/yino-persona/src/domain/style_slot.rs` | `StyleSlot`/`StyleMeta`、槽位分类、归一化、数字保护与 bigram Jaccard 判据 |
| `crates/yino-persona/src/application/{render,style_candidate,voice_instructions}.rs` | 稳定/动态段渲染、风格候选准入校验与语音静态基线渲染 |
| `crates/yino-persona/src/infrastructure/sqlite_persona_{store,read,codec,migrate,style,touch}.rs` | SQLite 连接与事务结算、真只读查询、行解码、v1→v2 备份迁移与去重、风格槽位写入发布淘汰、轻触冷却表读写 |
| `crates/yino-cli/src/runtime/persona_context.rs` 与 `persona_context_voice.rs` | 主会话稳定/动态片段装配、只读连接池与 `data_version` 缓存；语音只读动态尾段 |
| `crates/yino-cli/src/run_commands/run_persona_settlement.rs` 与 `run_semantic_salience.rs` | 轮后结算、疲劳仲裁与遥测、风格候选采集；语义显著性 v5 schema/prompt 与本地快筛 |
| `crates/yino-cli/src/voice_front_brain_{adapter,context,memory}.rs` | 语音前脑消息装配、动态尾段注入、低延迟记忆召回与共同记忆安全轻触 |
| `crates/yino-cli/src/runtime/affect_metrics.rs` | `affect-metrics` 日分片 JSONL 遥测结构与追加 |
| `crates/yino-cli/src/interactive_tui/{doctor_commands,doctor_persona_check}.rs` | `doctor` 挂载与人格只读健康检查 |
| `crates/yino-cli/src/persona_commands/{mod,eval,eval_cases}.rs` | `yino persona status/reset/eval` 参数、实现与 Golden Set |
| `crates/yino-daemon/src/infrastructure/{voice_tone,voice_style_policy,gateway_voice_tts,voice_tts_stream}.rs` | 语气头流式解析与指令映射、`style` 策略出口、HTTP TTS/cue 入参与流式会话复用分支 |
| `crates/yino-memory/src/retrieval/{types,pipeline,fallback_search}.rs` 与 `hub_search.rs` | `tags`/`since_ms` 查询契约、位图剪枝与时间窗过滤及多路径一致性 |

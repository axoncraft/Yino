# CLI 命令参考

命令行帮助是参数与可用子命令的权威来源：

```bash
yino --help
yino <COMMAND> --help
```

## 1. 任务交互与执行

```bash
# 启动终端全屏交互界面 (TUI)
yino
yino "解释当前工作区"

# 启动跨平台桌面工作台
yino desktop

# 非交互执行单次任务 (适合脚本与自动化流程)
yino run "为 API 添加错误处理"
yino run --format json "检查测试失败原因"

# 沿用当前工作区会话继续任务
yino run --continue "继续处理上一轮任务"

# 请求停止运行中的会话
yino stop
yino stop --session <SESSION_ID>
```

无子命令时，位置参数直接作为本轮 Personal Agent 请求执行，进入交互式 TUI。使用 `yino run` 可显式控制模型、会话、文件附件、工具白名单与结构化输出格式（Text 或 Json）。

## 2. 配置与环境初始化

```bash
yino setup                             # 交互式初始化向导
yino setup voice --help                 # 语音渠道配置（独立 [voice] 段，读写）
yino setup location --help              # 地理位置与腾讯签名 SK 配置（独立 [location] 段，读写）
yino config --help                     # 查看配置项（get / set / validate / edit 等）
yino config validate                   # 校验当前 config.toml 合法性
yino providers                         # 列出已配置的 Provider 状态
yino models                            # 查询可用模型列表
yino auth --help                       # 管理认证状态与登录
yino doctor                            # 运行系统全链路健康检查
yino doctor --check runtime --fix      # 检测并自动修复运行态环境
yino gateway --help                    # 管理 Gateway 多 Key、扫码配对、内网穿透与移动端推送（key / pair / tunnel / push 子命令）
yino gateway pair [--relay <URL>]      # 生成移动端一次性扫码配对二维码（启用穿透或传 --relay 时嵌入穿透参数）
yino gateway tunnel status             # 查看零配置内网穿透配置、宿主指纹与实时会话统计
yino gateway push devices              # 查看已登记的移动端推送设备脱敏摘要（支持 --format text|json）
yino notify send --session <id> --title <t> --summary <s> [--status info|running|success|warning|error] [--icon <icon>] [--correlation-key <k>] [--wake | --passive] [--expires-in 1h] [--json]
yino notify list --session <id> [--limit 50] [--json]
yino notify dismiss --session <id> --notification <id> [--json]
```

`yino notify` 让脚本或外部工具把任务进度写成通知：默认只展示，不创建回合；`--wake` 才额外触发一轮独立回合。同一 `--correlation-key` 的通知会在桌面与移动端折叠为一条并保留最新状态；`yino notify list` 返回未撤回、未过期的历史通知，`yino notify dismiss` 撤回指定通知。网络地址与凭据复用当前 `yino` 客户端配置。

`setup` 在本地验证并原子写入配置；手工修改 `config.toml` 或相邻 `.env` 后，后续命令执行时会自动重新加载。

`yino setup voice` 直接读写独立 `[voice]` 段与相邻 `.env` 密钥（同时支持交互式 `yino setup` 主菜单中的语音配置目录）：不带写入参数时读取当前脱敏配置；前脑快答模型通过 `--front-model <model|none>` 设置或清除（未设置时运行时自动回退到 `agent.default_model`）；识别优化支持 `--uplink-denoise <true|false>`、`--asr-correction <true|false>`、`--end-silence-ms <400..3000>` 与 `--hot-words <词1,词2|none>`；新建供应商支持 `--channel`、`--protocol`（`volcengine-ark-multimodal` / `dashscope`，省略 `--base-url` 与 `--api-key-env` 时自动填入默认值）、`--api-key` / `--clear-api-key`、`--rename-channel`、`--channel-enabled`、`--remove-channel`；语音产品支持 `--model`、`--id`、`--role`（`asr` / `tts`）、`--speaker`、`--rate`、`--boosting-table-id`、`--correct-table-id`、`--vocabulary-id`、`--tone-tags <标签列表|none>`（支持 `[sad]：悲伤 [amazed]：惊叹` 或逗号分隔）、`--remove-model` 与 `--reset`，写入经校验后由受锁原子事务提交，失败自动回滚。

移动端扫码配对、内网穿透与离线推送管理见 [Yino Mobile 移动端](./mobile.md)；语音供应商、ASR / TTS 产品与前脑模型字段见 [语音能力](./voice.md)。

`yino setup location` 读写 `[location]` 段与相邻 `.env` 密钥（同时支持交互式 `yino setup` 主菜单中的 Location 设置页）：不带写入参数时读取当前脱敏状态；支持 `--enabled <true|false>`、`--provider <tencent|amap>`、`--api-key-env <ENV>`、`--api-key <SECRET>` / `--clear-api-key`、`--secret-key-env <ENV|none>`、`--secret-key <SECRET>` / `--clear-secret-key`、`--test`（验证基准坐标逆地理编码连通性）与 `--reset`。写入经校验后由受锁原子事务提交。

## 3. 扩展与工具生态

```bash
yino mcp --help                        # 管理 MCP 服务器（list / get / add / remove / login / logout）
yino skills                            # 查看当前加载的技能列表
yino skills --summary                  # 查看已加载技能摘要
yino lsp --help                        # LSP 语言服务与代码诊断入口
```

工具调用受工具自身的 `Allowed` / `Forbidden` 二态执行权限、运行时安全边界和显式 `--tool` 白名单约束。图像生成与处理等高级能力由对应 Skill 或连接器按需提供，不占用 CLI 顶层子命令。

## 4. 后台常驻与守护服务 (Daemon)

```bash
# 系统服务管理（安装器已自动注册，服务损坏时可显式修复）
yino daemon install
yino daemon uninstall
yino daemon start
yino daemon stop
yino daemon status                     # 快速检查安装与运行状态
yino daemon restart

# 后台运维面
yino daemon health                     # 内部健康快照（租约、并发积压、订阅连接）
yino daemon drain                      # 排空待处理队列，安全停止服务
yino daemon run --root <YINO_ROOT> --config-path <CONFIG>
yino daemon attach <SESSION_ID>        # 重新挂接到指定会话事件流

# 独立前台 HTTP 网关
yino serve --host 127.0.0.1 --port 3000
```

Daemon 是 Yino 的常驻后台服务，负责接收输入、按工作区有序执行、托管定时任务并提供本机网关。客户端断开后，后台工作继续执行到终态。

## 5. 自动化、统计与度量

```bash
yino memory --help                     # 记忆卡片管理（stats / doctor / list / search / write / inspect / consolidate / quality / export / forget / archive）
yino memory write --kind preference --summary "偏好 PowerShell 7" --evidence "用户明确要求"   # 写入个人偏好
yino memory write --kind experience --summary "构建需隔离环境" --evidence "实测记录" --workspace-path <仓库路径>
yino memory search "PowerShell" --limit 5    # 混合检索记忆卡片
yino memory doctor --repair            # 校验加速索引完整性并自动重建异常代际
yino memory bench --cards 1000 --dim 128 --queries 200  # 在临时目录测算混合检索延迟分位数
yino cron --help                       # 管理定时任务（list / inspect / create / update / pause / resume / run / remove / tick / holiday）
yino cron create --name 巡检 --schedule "0 9 * * *" --prompt "巡检仓库" --wake session:session-01ARZ3NDEKTSV4RRFFQ69G5FAV
                                       # --wake 决定执行完唤醒哪条会话：向它注入一轮主 turn 继续跟进；
                                       # 形态为 session:<session-id>，给的是已登记会话的标识，
                                       # 省略时只记录运行事实，不产生任何投递
yino cron create --name 工时提醒 --schedule "workday:0 8-20 * * *" --prompt "提醒记录工时"
                                       # 计划表达式字段可自由组合：区间 1-9、步长 */5、范围步长 9-18/2；
                                       # 日历前缀 workday、holiday、weekend 按中国年历筛选，
                                       # weekday 只按周一到周五，不看节假日
yino cron create --name 节假问候 --schedule "holiday:0 10 * * *" --prompt "发送节日问候"
yino cron list --search 巡检            # 按关键词模糊过滤：匹配 job_id、名称、计划、prompt、Skill、workdir 与脚本
yino cron list --status active          # 只看指定状态：active / paused / completed / removed
yino cron inspect <JOB_ID>              # 查看配置详情、运行状态与最近 10 条执行记录（--runs 调整）
yino cron inspect 巡检                   # 模糊查任务：唯一命中给详情，多个命中列候选，零命中报错
yino cron tick --limit 20              # 手动推进一轮到期扫描；停机期间错过的触发点只顺延不执行
yino cron holiday sync                 # 拉取当前年与次年的法定节假日与调休安排
yino cron holiday sync --year 2026 --year 2027   # 指定年份，可重复
yino cron holiday status               # 查看已同步年份、数据目录与数据源
yino usage --period 7d                 # 查询最近 7 天 Token 消耗与成本看板
yino usage audit                       # 审计日志流水查询
yino pricing --help                    # 模型计费规则与成本核算
```

## 6. 系统维护与运维诊断

```bash
yino upgrade                           # 检查并平滑升级至最新版本
yino package                           # 生成便携式 Release 发行包
yino export --output <PATH>            # 导出运行数据
yino completion bash                   # 生成 Shell 自动补全脚本 (支持 bash/zsh/fish/powershell)
yino exec <COMMAND...>                 # 执行本机受控命令
```

Yino 自行判断是否继续既有工作，并按工作区自动管理上下文。会话层面的查看、删除、导出与修复走 `yino sessions`，例如：

```bash
yino sessions list                     # 列出会话（含标题、最近活动与轮次）
yino sessions list --all               # 含归档会话
yino sessions resume <id>               # 设置 --continue 的默认目标（会话 ID）
yino sessions reset <id>                # 保留会话与历史，只换一段新的运行窗口
```

`yino doctor --check persona` 检查动态风格引擎及其人格库健康状态（输出当前心境、疲劳度、习得风格计数与场景配额提示；旧版人格库会提示由写路径自动升级，只读检查本身不迁移数据）。

人格状态与离线评测命令：

```bash
yino persona status [--json] [--owner <id>]            # 查看人格状态、心境、疲劳度与风格统计；库不存在时不创建库
yino persona reset --reason <原因> [--owner <id>]      # 重置人格状态至基线（--reason 必填非空并记入审计；库不存在时不创建库）
yino persona eval [--golden-set <path>]                # 运行 7 项人格与情绪离线门禁评测（默认内置评测集，也可指定 JSON 文件）
```

`yino persona eval` 全部通过时退出码为 `0`，任一未通过时退出码为 `1`。

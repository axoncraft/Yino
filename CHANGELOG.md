# Changelog

本文件记录 Yino 的重要变更。格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.3.0] - 2026-12-30

Yino 首个正式版本发布：围绕「知你所想，办你所托」理念构建的跨端个人专属助理工作台。

### Added

- **多端统一体验**：同步提供桌面工作台（Windows / macOS / Linux）、移动端应用（Android / iOS）、终端 TUI 与双端随身悬浮助手，共享同一套网关协议、会话状态与能力边界。
- **双主题视觉系统**：内置「素宣 Paper」浅色与「曜石 Obsidian」暗色两套主题，支持 `paper` / `obsidian` / `system` 三态并跟随系统外观自动切换。
- **原生能力与语音通话**：桌面端支持原生菜单、托盘、开机自启动、`yino://` 深链与文件拖放；移动端支持原生底部操作单、相机与系统相册/文件选择器、原生全屏看图/视频/PDF 阅读、离线二维码识别与实时语音通话。
- **动态风格引擎**：内置默认人格基线（以「Yino」身份与「你」的自然称呼），沟通风格随使用持续动态演化，无需手工维护 `SOUL.md` 或上传自定义形象。
- **完整运行时与扩展能力**：包含有界 Provider 调用、自动上下文换窗、跨窗口便签、长期记忆（Markdown 卡片与图谱检索）、子代理委派、跨轮目标、Cron 定时任务、MCP 连接器、内置 `operate-yino` Skill 与网关配对/推送能力。
- **桌面托盘与随身悬浮助手增强**：新增独立托盘菜单窗口，支持主题切换、勿扰与悬浮岛开关、会话入口操作与版本信息展示；悬浮岛支持拖拽调整尺寸并持久化尺寸偏好。
- **会话入口与移动端语音交互**：统一会话入口操作与确认弹窗，收敛头部指标溢出展示；移动端新增语音输入模式与按住说话栏，以原生托盘替代附件面板。
- **运行时与文档同步**：加固 MCP 持久会话与运行时资源上限并补充测试；同步桌面与移动端文案、UI 契约门禁及双主题文档配图。

### Fixed

- **发行打包链路修复**：清理 Release 工作流、Linux `.deb` 与 macOS `.pkg` 构建和安装脚本、Scoop 安装脚本及 Homebrew 配方中对已废弃 `assets/defaults/SOUL.md` 的残留引用（默认人格基线已由运行时内置，无需分发 `SOUL.md`），修复各平台桌面端与后端安装包在打包阶段失败的问题。
- **打包资源静态守卫**：架构门禁新增对发行与安装脚本所引用 `assets/` 源文件的存在性校验，在本地与 CI 前置拦截同类失效引用。

## 版本记录

每次发布由 GitHub Release 随发行产物一并维护，包含修复项、变更项与升级注意事项：

- 最新发行：[Releases](https://github.com/axoncraft/Yino/releases/latest)
- 全部发行：[Releases](https://github.com/axoncraft/Yino/releases)

升级前请阅读对应发行说明中的破坏性变更与迁移步骤；升级后确认 `yino --version` 与 Daemon 版本一致。

[Unreleased]: https://github.com/axoncraft/Yino/compare/master...HEAD

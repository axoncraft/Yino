# Yino 客户端核心拆包与跨端架构规范

> **定位**：定义桌面端与移动端共享底座（`crates/yino-client-core` 与 `packages/yino-ui-core`）的分层边界、抽象端口与复用原则。

---

## 1. 设计目标与硬性边界

1. **纯远程遥控边界**：移动端仅通过网关接口与加密隧道连接已运行的 `yino-daemon`，不在手机内嵌本地执行环境，不引入任何工具审批流（仅支持 `builtin_ask_user_question` 交互式问答卡片）。
2. **数据一律经网关**：`yino-client-core` 与各客户端壳均不得依赖 `yino-daemon`、`yino-cli`、`yino-session`、`yino-session-runtime`、`yino-domain`、`rusqlite` 或 `yino-persona`。
3. **核心库与宿主框架解耦**：`crates/yino-client-core` 禁止依赖 `tauri` 或任何桌面/移动原生 GUI 库，确保同一份纯 Rust 核心可同时装配到 `yino-desktop`、`yino-mobile` 以及原生测试/CLI 工具。

---

## 2. Rust 客户端核心（`crates/yino-client-core`）

### 2.1 四大抽象端口（由宿主在组合根装配）

| 端口 | 职责 | 桌面端实现 | 移动端实现 |
| :--- | :--- | :--- | :--- |
| `ClientIdentity` | 注入 `session_channel` 与 `client_name`（决定提交信封渠道与来源） | `desktop` | `app` |
| `GatewayTransport` | 统一底层 HTTP 与 WebSocket 传输 | `DirectHttpWsTransport` | `DirectHttpWsTransport` / `TunnelTransport` |
| `SecretStorePort` | 云档案凭据读写删（明文仅走系统凭据库，不可用时显式降级 `SessionOnly`） | `DesktopSecretStore`（`keyring`） | Android Keystore / iOS Keychain |
| `VoiceEventSink` | 向 UI 宿主投递实时语音状态与控制事件 | `TauriVoiceSink`（`AppHandle::emit`） | Mobile `VoiceEventSink` |

### 2.2 共享职责边界

- **下沉至 `yino-client-core`**：连接档案与探活（`connection`）、网关 HTTP 客户端与语音/配置路由（`gateway` / `gateway_voice` / `config_gateway`）、会话流订阅与断点续订（`conversation`）、纯通知判定与摘要引擎（`notifications`）、工作区与会话投影（`workspace` / `session_source` / `session_menu` / `session_context`）、共享业务客户端（`automation` / `catalog` / `config` / `discovery` / `documents` / `goals` / `input_history` / `mcp_runtime` / `pricing` / `secrets` / `usage` / `voice` / `voice_config`）。
- **留在 `yino-desktop` 独享**：系统托盘与全局热键（`desktop_shell`）、DWM Mica / Vibrancy 窗口材质（`window_effects`）、窗口几何记忆（`window_state`）、本地终端（`terminal`）、原生目录与文件关联（`picker` / `workspace_apps` / `workspace_files`）、WebView2 失败看护（`ui_failure`）、本地服务拉起（`service_recovery`）、本地调试桥（`dev_server`）与桌面自检（`self_check`）。

---

## 3. 前端共享核心（`packages/yino-ui-core`）

- 共享令牌 `packages/yino-ui-core/src/tokens.css` 是唯一主题事实源，桌面端与移动端通过 `@source` 与 `@import` 接入，不复制令牌文件。
- 通过 `HostBridge`（`packages/yino-ui-core/src/hostBridge.ts`）抽象原生 `invoke` 与外部请求通道，使 `backend.ts`、`ipc*.ts`、`connectionState.ts` 与全部会话/问答/目标/记忆/用量视图实现零重复维护。
- 桌面布局壳（`WindowChrome`、280px 侧栏、45% 右侧停靠栏、命令面板与桌面快捷键）留在 `crates/yino-desktop/ui`。

---

## 4. 移动端宿主工程（`crates/yino-mobile`）与跨平台构建基线

- **客户端根目录与身份注入**：移动端在 Tauri `setup` 早期注入 `ClientIdentity::app()`，并通过 `yino_client_core::connection::store::install_client_root` 将应用专属数据目录（`app_data_dir()`）写入运行态，不修改进程环境变量，也不在零档案时自动生成本机 `local` 档案。
- **Android 系统证书验证桥接**：`crates/yino-mobile/src/android_tls.rs` 在 WebView 就绪后经 `wry::JniHandle::exec` 复制 Activity 上下文局部引用并移交至 `rustls_platform_verifier::android::init_with_env`，配合条件变量门控避免冷启动首次 HTTPS / WebSocket 探活抢跑；Android Gradle 侧通过 `cargo metadata` 动态接入 `rustls-platform-verifier-android` Maven 产物并保留 ProGuard 规则。
- **零本机污染的容器化 Android 构建**：可通过 `tools/android-builder/Dockerfile` 与 `scripts/build-android-docker.ps1` 在任意可用的 Docker 引擎（含远程 SSH 上下文）构建 `aarch64-linux-android` 与 `x86_64-linux-android` 双架构 APK，使用命名卷持久化 Cargo 与 Gradle 缓存而不依赖本机 JDK/NDK 安装。

---

## 5. 移动端原生交互与阅读规范

1. **禁止 Web 交互违和感**：
   - 禁止双指缩放、双击放大、长按图片/链接系统呼出菜单、非正文与非输入区右键/长按浏览器菜单；
   - Android `WebView` 关闭边缘拉伸光晕（`OVER_SCROLL_NEVER`）、关闭原生双轴滚动条并固定字号缩放比例（`textZoom = 100`）；
   - 触控设备禁止粘滞悬浮反馈，交互项仅保留按下态微缩与不透明度反馈（动效只使用合成器属性 `transform` 与 `opacity`）。
2. **原生导航几何、沉浸式聊天与单一顶栏**：
   - **移动端以沉浸式聊天为主，无竖屏常驻底栏**：全页共用唯一的 `52px` 顶部应用栏（首屏左侧为极简两横杠抽屉键、绝对居中 `Yino`、右侧通话键，无绿点与新会话图标；会话与二级页不放置浏览器式刷新键），禁止任何双顶栏叠放；
   - **推右缩放抽屉与高留白 App 化布局**：打开抽屉或手势拖动时，主屏向右推移缩放并应用按机型读取的屏幕物理圆角（Android 12+ 经 `WindowInsets.getRoundedCorner()` 透传，其余回退 `28px`）；抽屉顶部左 `Yino` 右搜索图标，中部垂直舒展主导航与极简会话列表（去时间戳、去游离灰点与常驻更多按钮，空工作区默认收起，长按弹操作单），底部左侧为主机锚点、右侧为扫码与设置入口；
   - **非聊天页全屏推入与边缘返回**：目标、自动化、记忆、用量、设置与搜索均为单顶栏全屏推入页，支持边缘右滑与 Android 14+ Predictive Back 返回。
3. **Android 原生系统集成与双主题全栈同步**：
   - 配置 `windowSoftInputMode="adjustResize"` 并接入 `WindowInsetsAnimationCompat` 逐帧同步软键盘与输入坞动画；
   - **双主题全栈同步**：应用内三态主题（素宣 Paper `#FCFCFB` / 曜石 Obsidian `#161614` / 跟随系统）必须同步驱动 `AppCompatDelegate.setDefaultNightMode`、`themes.xml`、`SplashScreen` 底色、`MaterialAlertDialogBuilder` 与原生 BottomSheet 表面色、PDF 阅读器暗色适配、通知强调色（`#1C1B18`）以及系统状态栏/导航栏图标极性；
   - 接入 `OnBackPressedDispatcher`，按「底部表单 -> 导航抽屉 -> 上层推入页 -> 切回对话页 -> `moveTaskToBack` 退至后台」优先级响应系统返回手势与物理返回键；
   - 提供 4 级语义化触觉反馈（选态 / 确认 / 告警 / 长按）与标准 Android `AudioFocus`（通话与外放音乐自动避让恢复）；iOS 平台显式返回中文降级说明。
4. **移动端阅读与输入人体工学**：
   - 对话流使用贴合窄屏的全宽边距（`14px`），不展示桌面端右侧悬浮刻度条（`MessageRail`），「回到最新」按钮采用触控友好尺寸；
   - 移动端正文与代码块行间舒适可读（`15.5px / 1.65`），代码块与宽表支持单手横向惯性滑动并隔离返回手势冲突；
   - 输入框字号取 `16px` 防止 iOS 聚焦自动放大，软键盘按 `Enter` 执行换行（发送按钮或外接键盘 `Cmd/Ctrl + Enter` 提交），主按钮区内置图片选择入口，点击对话流空白处自动收起软键盘。

---

## 6. 原生能力桥接与托管存储规范

1. **共用原生操作底座**：Android 侧统一由 `YinoNativeSheet`（Material 3 `BottomSheetDialog` 与 `MaterialAlertDialogBuilder`）与 `YinoNativePlatform` 门面承接所有短交互操作单、打开方式菜单、单选列表与危险二次确认，避免业务侧重复编写 JNI 与布局。
2. **附件持久化托管与标准 `ACTION_VIEW`**：
   - Android 侧正文附件下载至 `context.filesDir/attachments/<hash>/<name>`（与 `FileProvider` 的 `<files-path>` 严格对齐，并对旧版 `dataDir` 索引执行启动期自动幂等迁移），按 `(profile_id, normalized_remote_path)` 建立索引并支持存在性自愈、同名覆盖与设置页一键清理；
   - 点击已下载附件弹出原生 Material 3「4 列圆角卡片宫格」操作单（与输入坞「+」托盘一致：顶部文件类型角标、文件名与体积、关闭键及 4 列图标卡片，支持下滑/遮罩/返回键关闭），按类型提供「安装应用」（APK 前置 `canRequestPackageInstalls()` 引导与回前台自动续装）、「内置阅读」（原生 `PdfRenderer`）、「内置预览」（文本/Markdown），以及统一的单个「其他应用」入口（非 APK 走标准 `Intent.ACTION_VIEW` 支持设为默认/仅一次，APK 走外部应用选择器以便选用文件管理器或工具软件）、「分享文件」（`ACTION_SEND` 带 `ClipData` 权限透传与 APK MIME 兜底）、「存到下载」（导出至 `Download/Yino`）、「重新下载」与「清理文件」。
3. **原生媒体、扫码与系统集成**：
   - 拍照、选相册与选文件走官方 `ActivityResultContracts`（`TakePicture` / `PickMultipleVisualMedia` / `OpenMultipleDocuments`）；
   - 二维码扫码走 `YinoQrScannerActivity`（Camera2 + ZXing 离线解码 + 手电筒 + Photo Picker）；
   - 看图、全屏视频与 PDF 分别走 `YinoImageViewerActivity`（更多与聊天长按操作单统一复用 4 列宫格 `YinoNativeSheetGrid`）、`YinoVideoPlayerActivity`（优先经本地回环代理连续流式播放并支持从内嵌播放器传递毫秒位置无缝续播）、`YinoPdfViewerActivity`；会话正文、横向媒体货架与文件预览面板中的音视频支持符合双主题令牌的内嵌播放（合成层 `scaleX` 进度拖动、静音、播放/缓冲态切换，并按整秒节流时间文字更新）。移动端内嵌视频通过原生 `YinoVideoPoster`（`MediaMetadataRetriever`）抽首帧并缓存至应用缓存目录，经回环代理 `/poster` 路由供 WebView 渲染静态封面，点击播放后懒挂载 `<video>`、滚出视口卸载释放硬件解码器。
   - HTTP(S) 网页走 Chrome Custom Tabs（随深浅主题切换）；屏幕常亮走 `FLAG_KEEP_SCREEN_ON`。
   - `packages/yino-ui-core` 通过 `isMobileNativeHost()` 与桌面端严格隔离，并通过 `backRegistry` 将系统返回手势桥接至共享兜底浮层。

import { call, isDesktopHost } from './backend';
import type { TurnStageKind } from './conversation/turnProgress';
import type {
  DesktopPreferences,
  IslandNotificationPayload,
  IslandNotificationSound,
  IslandNotificationTone,
  IslandPreferences,
  IslandResizeDirection,
  PresentationMode,
  ThemeId,
} from './types';

// ------------------------------------------------------------ 桌面偏好

/** 读取桌面偏好。 */
export const desktopPreferences = (): Promise<DesktopPreferences> => call('desktop_preferences');

/** 切换界面使用模式（日常办公 / 软件工程）。 */
export const desktopSetPresentationMode = (
  mode: PresentationMode,
): Promise<DesktopPreferences> => call('desktop_set_presentation_mode', { mode });

/** 设置是否发送系统通知。 */
export const desktopSetNotifications = (enabled: boolean): Promise<DesktopPreferences> =>
  call('desktop_set_notifications', { enabled });

/** 更新独立系统级桌面灵动岛与唤醒词偏好。 */
export const desktopSetIslandPreferences = (
  island: IslandPreferences,
): Promise<DesktopPreferences> => call('desktop_set_island_preferences', { island });

/** 把桌面灵动岛复位到当前停靠边的居中位置。 */
export const desktopResetIslandPosition = (): Promise<DesktopPreferences> =>
  call('desktop_reset_island_position');

// ------------------------------------------------------------ 桌面灵动岛跨窗通道

/** 主窗口向灵动岛同步的实时运行态摘要。 */
export interface IslandRuntimeSyncState {
  workspaceId: string | null;
  workspaceName: string | null;
  sessionId: string | null;
  sessionTitle: string | null;
  destination: string | null;
  working: boolean;
  /** 当前跨工作区正在执行的会话总数。 */
  runningSessionCount?: number;
  /** 离散运行阶段类别（供悬浮球状态气泡驱动语义指示器，零高频流式抖动）。 */
  workingStageKind?: TurnStageKind | null;
  /** 主会话空闲时，后台运行中会话的简短标题。 */
  workingBackgroundTitle?: string | null;
  workingText: string | null;
  /** 正在执行的工具意图/命令或流式回复实时节选。 */
  workingDetail?: string | null;
  /** 与主窗口工作状态行同源的主文案（含轮次序号与渠道）。 */
  workingPrimary?: string | null;
  /** 本轮开始时间戳（毫秒），供悬浮球本地渲染等宽耗时。 */
  workingStartedAtMs?: number | null;
  /** 当前运行轮次是否支持在悬浮球原位停止。 */
  canInterrupt?: boolean;
  /** 主窗口当前生效/运行中的模型名。 */
  activeModel?: string | null;
  /** 主窗口当前生效/运行中的推理强度。 */
  activeReasoningEffort?: string | null;
  /** 静息态最近一条助手回复简短预览。 */
  lastReplyPreview?: string | null;
  /** 主工作台窗口当前是否位于前台聚焦态（前台时灵动岛自动吸边隐身，避免遮挡指标条）。 */
  mainFocused?: boolean;
  pendingQuestion: {
    sessionId: string;
    callId: string;
    questionId: string;
    header: string;
    question: string;
    options: readonly { label: string; description?: string }[];
    /** 本次提问包含的总问题数（>1 时引导前往主窗口完整作答）。 */
    questionCount?: number;
    /** 是否为多选题（多选时引导前往主窗口完整作答）。 */
    multiple?: boolean;
    /** 提问状态（pending / extended / suspended）。 */
    status?: string;
    /** 截止时间戳（毫秒）；挂起或无限时为空。 */
    deadlineAtMs?: number | null;
  } | null;
  gatewayAvailable: boolean;
}

/** 灵动岛向主窗口发出的导航动作。 */
export interface IslandMainActionPayload {
  action: 'show' | 'open_session' | 'open_settings';
  sessionId?: string | null;
  settingsSection?: string | null;
}

/** 唤醒词通话事件载荷（带单调序号防冷启与事件重复触发）。 */
export interface IslandWakeCallPayload {
  seq?: number;
  wakeWord: string;
  source: string;
}

/** 灵动岛语音唤醒监听器实时状态。 */
export interface IslandWakeStatusPayload {
  state: 'off' | 'listening' | 'paused' | 'denied' | 'unavailable';
  engine: 'speech-api' | 'vad-gateway' | 'none';
  detail: string;
}

/** 灵动岛首帧就绪报到，静默显现并返回待消费的冷启唤醒载荷。 */
export const islandNotifyReady = (): Promise<IslandWakeCallPayload | null> =>
  call('island_notify_ready');

/** 调整悬浮球窗口形态（收起 / 边缘探头 / 消息横幅 / 展开抽屉）。 */
export const islandSetSurface = (params: {
  expanded: boolean;
  alert?: boolean;
  tucked?: boolean;
  edgePeek?: boolean;
  fanOpen?: boolean;
  fanLabel?: boolean;
  bubbleWidth?: number;
  bubbleHeight?: number;
  width?: number;
  height?: number;
  focus?: boolean;
}): Promise<void> => call('island_set_surface', { params });

/** 弹出悬浮球原生操作系统右键菜单（浮出窗外、不裁切）。 */
export const islandShowContextMenu = (): Promise<void> => call('island_show_context_menu');

/** 订阅原生右键菜单点击动作事件。 */
export async function listenIslandMenuAction(
  handler: (action: 'chat' | 'call' | 'snip') => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string>('yino://island-menu-action', (event) => {
    const action = event.payload;
    if (action === 'chat' || action === 'call' || action === 'snip') {
      handler(action);
    }
  });
}

/** 伴侣专属全局热键注册状态。 */
export interface ShortcutRegistrationStatus {
  preset: 'off' | 'alt-shift-space' | 'ctrl-shift-space' | 'alt-space';
  accelerator: string | null;
  registered: boolean;
  error: string | null;
}

/** 查询伴侣专属全局热键注册状态。 */
export const islandShortcutStatus = (): Promise<ShortcutRegistrationStatus> =>
  call('island_shortcut_status');

/** 区域截屏能力探测结果。 */
export interface ScreenCaptureCapability {
  supported: boolean;
  platform: string;
  reason: string | null;
}

/** 区域截屏执行结果。 */
export interface ScreenCaptureResult {
  status: 'captured' | 'cancelled' | 'unsupported';
  attachment: { name: string; path: string; size?: number } | null;
  reason: string | null;
  /** 截图指纹（Windows 路径返回，供剪贴板芯片忽略刚截的图）。 */
  fingerprint?: string | null;
}

/** 探测当前环境的区域截屏能力。 */
export const screenCaptureCapability = (): Promise<ScreenCaptureCapability> =>
  call('screen_capture_capability');

/** 发起区域截屏并暂存为 PNG 附件。 */
export const screenCaptureRegion = (): Promise<ScreenCaptureResult> =>
  call('screen_capture_region');

/** 订阅伴侣专属全局热键唤出快问事件。 */
export async function listenIslandToggleQuickAsk(handler: () => void): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<void>('yino://island-toggle-quick-ask', () => handler());
}

/** 向灵动岛发送一条试听/预览消息，验证接收微动画与提示音链路。 */
export const islandTestNotification = (params?: {
  title?: string;
  body?: string;
  tone?: IslandNotificationTone;
  silent?: boolean;
}): Promise<boolean> => call('island_test_notification', params ?? {});

/** 当灵动岛 WebView 尚未解锁音频时，借道主窗口播放同一套本地合成提示音。 */
export const islandPlayAudioFallback = (params: {
  sound: IslandNotificationSound;
  tone?: IslandNotificationTone;
}): Promise<void> => call('island_play_audio_fallback', params);

/** 发起灵动岛原生拖拽。 */
export const islandBeginDrag = (): Promise<void> => call('island_begin_drag');

/** 开始原生 OS 八向拖拽缩放悬浮球抽屉。 */
export const islandBeginResize = (direction: IslandResizeDirection): Promise<void> =>
  call('island_begin_resize', { direction });

/** 结束悬浮球抽屉缩放并主动落盘尺寸。 */
export const islandEndResize = (): Promise<void> => call('island_end_resize');

/** 前端松手时 0ms 主动触发磁吸与落盘。 */
export const islandEndDrag = (): Promise<void> => call('island_end_drag');

/** 触发唤醒词直通灵动岛语音通话。 */
export const islandTriggerWakeCall = (params?: {
  wakeWord?: string;
  source?: string;
}): Promise<void> => call('island_trigger_wake_call', params ?? {});

/** 主窗口向灵动岛推送运行态摘要。 */
export const islandSyncState = (state: IslandRuntimeSyncState): Promise<void> =>
  call('island_sync_state', { state });

/** 灵动岛拉取最近一次主窗口运行态摘要。 */
export const islandGetState = (): Promise<Partial<IslandRuntimeSyncState>> =>
  call('island_get_state');

/** 上报灵动岛当前是否持有活跃语音通话（主窗收进托盘时避免误挂断）。 */
export const islandSetVoiceActive = (active: boolean): Promise<void> =>
  call('island_set_voice_active', { active });

/** 灵动岛向设置页同步实时语音唤醒监听状态。 */
export const islandSyncWakeStatus = (status: IslandWakeStatusPayload): Promise<void> =>
  call('island_sync_wake_status', { status });

/** 读取灵动岛语音唤醒监听器的最新状态快照。 */
export const islandGetWakeStatus = (): Promise<IslandWakeStatusPayload> =>
  call('island_get_wake_status');

/** 灵动岛静默通知主窗口刷新工作区/会话与提问态（不唤起主窗、不抢焦点）。 */
export const islandNotifySessionChanged = (sessionId?: string | null): Promise<void> =>
  call('island_notify_session_changed', { sessionId: sessionId ?? null });

/** 查询当前持有活跃语音会话的窗口标签（`main` / `companion-island` / null）。 */
export const voiceActiveOwner = (): Promise<string | null> => call('voice_active_owner');

/** 从灵动岛唤起主窗口并执行指定导航。 */
export const islandOpenMain = (payload: IslandMainActionPayload): Promise<void> =>
  call('island_open_main', {
    action: payload.action,
    sessionId: payload.sessionId ?? null,
    settingsSection: payload.settingsSection ?? null,
  });

/** 订阅双窗口主题同步事件。 */
export async function listenThemeChanged(
  handler: (theme: ThemeId) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<ThemeId>('yino://theme-changed', (event) => handler(event.payload));
}

/** 订阅双窗口使用模式同步事件。 */
export async function listenPresentationModeChanged(
  handler: (mode: PresentationMode) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<PresentationMode>('yino://presentation-mode-changed', (event) =>
    handler(event.payload === 'engineering' ? 'engineering' : 'everyday'),
  );
}

/** 订阅双窗口灵动岛偏好同步事件。 */
export async function listenIslandPreferencesChanged(
  handler: (prefs: IslandPreferences) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<IslandPreferences>('yino://island-preferences-changed', (event) =>
    handler(event.payload),
  );
}

/** 订阅唤醒词直通灵动岛通话事件。 */
export async function listenIslandWakeCall(
  handler: (payload: IslandWakeCallPayload) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<IslandWakeCallPayload>('yino://island-wake-call', (event) =>
    handler(event.payload),
  );
}

/** 订阅主窗口同步到灵动岛的运行态摘要。 */
export async function listenIslandState(
  handler: (state: IslandRuntimeSyncState) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<IslandRuntimeSyncState>('yino://island-state', (event) =>
    handler(event.payload),
  );
}

/** 订阅灵动岛发给主窗口的导航动作。 */
export async function listenIslandMainAction(
  handler: (payload: IslandMainActionPayload) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<IslandMainActionPayload>('yino://island-main-action', (event) =>
    handler(event.payload),
  );
}

/** 订阅灵动岛语音唤醒监听器的实时状态。 */
export async function listenIslandWakeStatus(
  handler: (payload: IslandWakeStatusPayload) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<IslandWakeStatusPayload>('yino://island-wake-status', (event) =>
    handler(event.payload),
  );
}

/** 订阅语音会话归属窗口变化事件（灵动岛据此在主窗通话期自动暂停唤醒监听）。 */
export async function listenVoiceOwnerChanged(
  handler: (owner: string | null) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string | null>('yino://voice-owner-changed', (event) =>
    handler(typeof event.payload === 'string' ? event.payload : null),
  );
}

/** 订阅灵动岛静默会话变更事件（主窗据此静默刷新侧栏与待答提问，不抢焦点）。 */
export async function listenIslandSessionChanged(
  handler: (payload: { sessionId?: string | null }) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<{ sessionId?: string | null }>('yino://island-session-changed', (event) =>
    handler(event.payload ?? {}),
  );
}

/** 订阅灵动岛接管系统通知后投递的实时消息。 */
export async function listenIslandNotification(
  handler: (payload: IslandNotificationPayload) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<IslandNotificationPayload>('yino://island-notification', (event) => {
    if (event.payload !== null && typeof event.payload === 'object') {
      handler(event.payload);
    }
  });
}

/** 订阅灵动岛音频未解锁时委托主窗口播放的本地合成提示音事件。 */
export async function listenIslandAudioFallback(
  handler: (payload: { sound: IslandNotificationSound; tone?: IslandNotificationTone }) => void,
): Promise<() => void> {
  if (!isDesktopHost()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<{ sound: IslandNotificationSound; tone?: IslandNotificationTone }>(
    'yino://island-audio-fallback',
    (event) => {
      if (event.payload !== null && typeof event.payload === 'object') {
        handler(event.payload);
      }
    },
  );
}

/** 移动端系统通知权限与推送偏好。 */
export interface MobileNotificationPrefs {
  /** 系统是否允许发通知。 */
  permission: 'granted' | 'denied';
  /** 网关是否开启离线推送。 */
  pushEnabled: boolean;
  /** 通知预览策略。 */
  previewMode: 'redacted' | 'summary';
}

/** 读取移动端通知权限与推送偏好（顺带刷新网关配置）。 */
export const mobileNotificationPrefs = (): Promise<MobileNotificationPrefs> =>
  call('mobile_notification_prefs');

/** 打开系统应用设置页，用于恢复被拒绝的通知权限。 */
export const mobileOpenAppSettings = (): Promise<void> => call('mobile_open_app_settings');

/** 原生安全区与输入法边界（逻辑像素）。 */
export interface NativeInsetsPayload {
  safeTop: number;
  safeRight: number;
  safeBottom: number;
  safeLeft: number;
  imeBottom: number;
  gestureLeft: number;
  gestureRight: number;
  navMode: 'gesture' | 'buttons' | 'unknown';
  rootWidth: number;
  rootHeight: number;
  /** 设备屏幕物理圆角半径（逻辑像素，旧版或不支持时缺省或为 0）。 */
  cornerRadius?: number;
  /** 原生实时推送单调递增序号，用于丢弃乱序到达的旧快照；IPC/缓存快照缺省。 */
  seq?: number;
  /** 是否处于原生 IME `WindowInsetsAnimation` 逐帧回调中。 */
  imeAnimating?: boolean;
  /** 原生 IME 动画的目标底部高度（CSS px）；0 表示正在收起。 */
  imeTargetBottom?: number;
}

/** 移动宿主设备能力探测结果。 */
export interface MobileDeviceCapabilities {
  hasHardwareKeyboard: boolean;
  navMode: 'gesture' | 'buttons' | 'unknown';
  insets: NativeInsetsPayload | null;
}

/** 主动拉取移动宿主设备能力与最新缓存安全区。 */
export const mobileDeviceCapabilities = (): Promise<MobileDeviceCapabilities> =>
  call('mobile_device_capabilities');

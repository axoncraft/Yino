/*
 * 独立系统级悬浮球与语音唤醒偏好的跨端类型定义。
 *
 * 从 `types.ts` 按领域拆出，保持类型模块内聚并严格控制在单文件行数上限内。
 */

/** 悬浮球接收消息时的本地提示音风格。 */
export type IslandNotificationSound = 'knock' | 'chime' | 'bubble' | 'bell' | 'off';

/** 悬浮球消息语义色调。 */
export type IslandNotificationTone = 'ok' | 'warning' | 'danger' | 'info';

/** 悬浮球接管系统通知时收到的实时消息载荷。 */
export interface IslandNotificationPayload {
  /** 单调递增序号，用于每次新消息重播接收微动画与去重。 */
  seq: number;
  /** 消息类别：`turn` / `question` / `update` / `test`。 */
  kind: string;
  /** 语义色调：`ok` / `warning` / `danger` / `info`。 */
  tone: IslandNotificationTone;
  /** 通知标题。 */
  title: string;
  /** 通知摘要正文。 */
  body: string;
  /** 关联会话标识（点击卡片直达对应会话）。 */
  sessionId?: string | null;
  /** 非会话类动作（如 `open_settings`）。 */
  action?: string | null;
  /** 目标设置分区（如 `about`）。 */
  settingsSection?: string | null;
  /** 为真时仅播放接收微动画而不重复发声（如设置页已先播音的试听场景）。 */
  silent?: boolean;
  /** 投递时刻（毫秒时间戳）。 */
  atMs?: number;
}

/** 浮窗专属全局唤出热键预设档。 */
export type QuickShortcutPreset = 'off' | 'alt-shift-space' | 'ctrl-shift-space' | 'alt-space';

/** 悬浮球自由二维坐标（相对工作区可移动区间的万分比双射 `0..=10000`）。 */
export interface FreePosition {
  xPermille: number;
  yPermille: number;
}

/** 展开态抽屉自定义内容尺寸（逻辑像素，不含阴影安全边距）。 */
export interface DrawerSize {
  width: number;
  height: number;
}

/** 抽屉原生八向缩放方向。 */
export type IslandResizeDirection = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

/** 悬浮球与唤醒词客户端偏好。 */
export interface IslandPreferences {
  /** 是否启用独立系统级悬浮球浮窗。 */
  enabled: boolean;
  /** 是否允许鼠标拖拽自由摆放。 */
  draggable: boolean;
  /** 接收消息时的本地提示音风格。 */
  notificationSound?: IslandNotificationSound;
  /** 是否启用语音唤醒词直通通话。 */
  wakeWordEnabled: boolean;
  /** 唤醒词列表（每行一个）。 */
  wakeWords: string[];
  /** 浮窗专属全局唤出热键预设档。 */
  quickShortcut?: QuickShortcutPreset;
  /** 进入主窗口默认自动贴边隐藏；开启后桌面待机静息时也自动贴边探头隐藏。 */
  autoSleep?: boolean;
  /** 上次停靠的显示器标识（隐式记忆）。 */
  monitorId?: string | null;
  /** 悬浮球自由坐标（隐式记忆）。 */
  assistantPosition?: FreePosition | null;
  /** 展开态抽屉自定义内容尺寸（隐式记忆）。 */
  drawerSize?: DrawerSize | null;
  /** 抽屉顶栏图钉态（隐式记忆）。 */
  drawerPinned?: boolean;
  /** 临时勿扰截止时间戳（毫秒，隐式记忆）。 */
  dndUntilMs?: number | null;
}

/** 当前桌面平台的独立浮窗能力探测结果。 */
export interface IslandCapability {
  /** 是否支持独立透明置顶浮窗精确定位。 */
  supported: boolean;
  /** 平台或显示协议标识。 */
  platform: string;
  /** 不支持时的中文说明。 */
  reason: string | null;
}

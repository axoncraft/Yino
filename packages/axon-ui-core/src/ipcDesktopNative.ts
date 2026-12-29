import { call, callRaw, isDesktopHost } from './backend';
import { mobileShowConfirmDialog } from './ipcMobileNative';

/** 原生上下文菜单单条输入。 */
export interface NativeMenuItemInput {
  id: string;
  label: string;
  enabled?: boolean;
  checked?: boolean;
  shortcut?: string;
  separatorBefore?: boolean;
}

/** 桌面原生确认对话框入参。 */
export interface DesktopConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  kind?: 'info' | 'warning' | 'error';
}

/** 任务栏 / Dock 状态。 */
export interface TaskbarStateInput {
  running: boolean;
  progressPercent?: number | null;
  badgeCount: number;
  attention: boolean;
}

/** 开机自启动状态。 */
export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  minimized: boolean;
  targetPath: string;
  reason: string | null;
}

/** 深链协议注册状态。 */
export interface DeepLinkStatus {
  supported: boolean;
  registered: boolean;
  scheme: string;
}

/** 深链动作载荷。 */
export interface DeepLinkAction {
  action: 'open_session' | 'open_settings' | 'new_chat';
  sessionId?: string | null;
  settingsSection?: string | null;
}

/** 桌面端已准备完毕的本地附件元数据。 */
export interface DesktopPreparedAttachment {
  localPath: string;
  fileName: string;
  sizeBytes: number;
  isCloudCache: boolean;
}

let activeMenuHandler: { token: string; onSelect: (id: string) => void } | null = null;
let menuListenerPromise: Promise<void> | null = null;
let menuSeq = 0;

function ensureNativeMenuListener(): Promise<void> {
  if (menuListenerPromise !== null) return menuListenerPromise;
  menuListenerPromise = import('@tauri-apps/api/event')
    .then(({ listen }) =>
      listen<{ token: string; id: string }>('axon://native-menu-action', (event) => {
        if (activeMenuHandler !== null && activeMenuHandler.token === event.payload.token) {
          const handler = activeMenuHandler.onSelect;
          activeMenuHandler = null;
          handler(event.payload.id);
        }
      }),
    )
    .then(() => undefined)
    .catch(() => {
      menuListenerPromise = null;
    });
  return menuListenerPromise;
}

/** 生成本次菜单唯一令牌。 */
export function nextNativeMenuToken(): string {
  menuSeq += 1;
  return `m${Date.now()}_${menuSeq}`;
}

/** 注册原生菜单点击回调（单槽覆盖，避免用户点击窗外取消菜单时残留闭包）。 */
export async function registerNativeMenuHandler(
  token: string,
  onSelect: (id: string) => void,
): Promise<void> {
  await ensureNativeMenuListener();
  activeMenuHandler = { token, onSelect };
}

/** 弹出桌面端 OS 原生上下文菜单（本地壳命令走 callRaw，不触发远端断连探活）。 */
export async function desktopShowContextMenu(
  items: NativeMenuItemInput[],
  onSelect: (id: string) => void,
): Promise<void> {
  if (items.length === 0) return;
  const token = nextNativeMenuToken();
  await registerNativeMenuHandler(token, onSelect);
  try {
    await callRaw<void>('desktop_show_context_menu', { token, items });
  } catch (error) {
    if (activeMenuHandler?.token === token) activeMenuHandler = null;
    throw error;
  }
}

/** 弹出桌面端系统原生模态确认对话框。 */
export const desktopConfirmDialog = (options: DesktopConfirmOptions): Promise<boolean> =>
  callRaw<boolean>('desktop_confirm_dialog', {
    title: options.title,
    message: options.message,
    confirmLabel: options.confirmLabel ?? null,
    cancelLabel: options.cancelLabel ?? null,
    kind: options.kind ?? 'info',
  });

/**
 * 跨平台破坏性二次确认：
 * - 桌面 Tauri 宿主走 `tauri-plugin-dialog` 原生模态框；
 * - 移动端原生宿主走 Material 3 `MaterialAlertDialogBuilder`；
 * - 纯浏览器预览返回 `null`，由调用方回退至 Web `<Dialog>`。
 */
export async function confirmDestructiveAction(options: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}): Promise<boolean | null> {
  if (isDesktopHost()) {
    try {
      return await desktopConfirmDialog({
        title: options.title,
        message: options.message,
        confirmLabel: options.confirmLabel,
        cancelLabel: options.cancelLabel,
        kind: options.danger ? 'warning' : 'info',
      });
    } catch {
      return null;
    }
  }
  const hasTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  if (hasTauri) {
    try {
      return await mobileShowConfirmDialog({
        title: options.title,
        message: options.message,
        confirmLabel: options.confirmLabel ?? '确定',
        cancelLabel: options.cancelLabel ?? '取消',
        danger: options.danger,
      });
    } catch {
      return null;
    }
  }
  return null;
}

/** 更新任务栏 / Dock 进度条、未读角标与注意力提醒。 */
export const desktopSetTaskbarState = (input: TaskbarStateInput): Promise<void> =>
  callRaw<void>('desktop_set_taskbar_state', {
    running: input.running,
    progressPercent: input.progressPercent ?? null,
    badgeCount: input.badgeCount,
    attention: input.attention,
  });

/** 读取开机自启动状态。 */
export const desktopAutostartStatus = (): Promise<AutostartStatus> =>
  callRaw<AutostartStatus>('desktop_autostart_status');

/** 开启或关闭开机自启动。 */
export const desktopSetAutostart = (
  enabled: boolean,
  minimized: boolean,
): Promise<AutostartStatus> => callRaw<AutostartStatus>('desktop_set_autostart', { enabled, minimized });

/** 查询 `axon://` 深链协议注册状态。 */
export const desktopDeepLinkStatus = (): Promise<DeepLinkStatus> =>
  callRaw<DeepLinkStatus>('desktop_deep_link_status');

/** 注册 `axon://` 深链协议。 */
export const desktopRegisterDeepLink = (): Promise<DeepLinkStatus> =>
  callRaw<DeepLinkStatus>('desktop_register_deep_link');

/** 读取并消费冷启动暂存的深链动作。 */
export const desktopTakePendingDeepLink = (): Promise<DeepLinkAction | null> =>
  callRaw<DeepLinkAction | null>('desktop_take_pending_deep_link');

/** 准备桌面端正文附件本地路径（本机直用，云档案/远程文件受管缓存下载）。 */
export const desktopAttachmentPrepare = (
  source: string,
  fileName?: string,
): Promise<DesktopPreparedAttachment> =>
  call<DesktopPreparedAttachment>('desktop_attachment_prepare', {
    source,
    fileName: fileName ?? null,
  });

/** 弹出桌面端原生附件操作菜单。 */
export const desktopAttachmentOpenMenu = (
  token: string,
  localPath: string,
  canPreview: boolean,
): Promise<void> =>
  callRaw<void>('desktop_attachment_open_menu', { token, localPath, canPreview });

/** 执行桌面端原生附件菜单选中的动作。 */
export const desktopAttachmentExecute = (
  token: string,
  localPath: string,
  action: string,
): Promise<void> => callRaw<void>('desktop_attachment_execute', { token, localPath, action });

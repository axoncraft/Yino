import { call, isDesktopHost, isNativeHost } from './backend';
import type { StagedAttachment } from './types';

/** 是否运行在 Android 原生宿主内（当前原生桥接仅实现 Android）。 */
export const isAndroidNativeHost = (): boolean =>
  isNativeHost() &&
  !isDesktopHost() &&
  typeof navigator !== 'undefined' &&
  /android/i.test(navigator.userAgent);

/**
 * 是否运行在可用的移动端原生宿主内。
 *
 * 当前仓库尚未构建 iOS 原生桥接（gen/apple），对 iOS 返回 false 以便
 * 优雅回退到 Web 界面，避免调用缺失的原生指令报错。
 */
export const isMobileNativeHost = (): boolean => isAndroidNativeHost();

/** 原生底部操作单条目。 */
export interface NativeActionSheetItem {
  id: string;
  label: string;
  subtitle?: string;
  section?: string;
  selected?: boolean;
  chevron?: boolean;
  danger?: boolean;
  disabled?: boolean;
  icon?: string;
  badge?: string;
}

/** 原生底部操作单配置。 */
export interface NativeActionSheetSpec {
  title: string;
  subtitle?: string;
  cancelLabel?: string;
  layout?: 'list' | 'grid';
  badge?: string;
  items: NativeActionSheetItem[];
}

/** 原生确认弹窗配置。 */
export interface NativeConfirmDialogSpec {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
}

/** 原生媒体选择结果。 */
export interface NativePickMediaResult {
  attachments: StagedAttachment[];
  skippedTooLarge: number;
}

/** 原生看图器图片项。 */
export interface NativeImageViewerItem {
  remotePath?: string;
  dataBase64?: string;
  mime?: string;
  title?: string;
}

/** 弹出原生 Material 3 底部操作单并返回选中 id；取消返回 null。 */
export const mobileShowActionSheet = (spec: NativeActionSheetSpec): Promise<string | null> =>
  call('mobile_show_action_sheet', { spec });

/** 弹出原生 Material 3 确认弹窗。 */
export const mobileShowConfirmDialog = (spec: NativeConfirmDialogSpec): Promise<boolean> =>
  call('mobile_show_confirm_dialog', { spec });

/** 显示系统原生轻提示 Toast。 */
export const mobileShowToast = (message: string): Promise<void> =>
  call('mobile_show_toast', { message });

/** 通过系统 Share Sheet 分享文本。 */
export const mobileShareText = (text: string, title?: string): Promise<boolean> =>
  call('mobile_share_text', { text, title: title ?? null });

/** 通过系统 Share Sheet 分享本地文件。 */
export const mobileShareFile = (path: string, mime?: string, name?: string): Promise<boolean> =>
  call('mobile_share_file', { path, mime: mime ?? null, name: name ?? null });

/** 将前端已读取的图片字节缓存到本地后通过系统 Share Sheet 分享。 */
export const mobileShareImageBytes = (
  base64Data: string,
  name: string,
  mime: string,
): Promise<boolean> => call('mobile_share_image_bytes', { base64Data, name, mime });

/** 设置屏幕常亮（Android 原生 FLAG_KEEP_SCREEN_ON）。 */
export const mobileSetKeepScreenOn = (enabled: boolean): Promise<boolean> =>
  call('mobile_set_keep_screen_on', { enabled });

/** 调用原生相机 / Photo Picker / SAF 选择文件并直接上传暂存。 */
export const mobilePickMedia = (
  mode: 'camera' | 'album' | 'file',
): Promise<NativePickMediaResult> => call('mobile_pick_media', { mode });

/** 打开原生全屏看图器。 */
export const mobileOpenImageViewer = (
  items: NativeImageViewerItem[],
  initialIndex = 0,
): Promise<boolean> => call('mobile_open_image_viewer', { items, initialIndex });

/** 原生全屏视频播放器（可选传入当前播放毫秒位置无缝续播）。 */
export const mobileOpenVideoPlayer = (
  url: string,
  title?: string,
  remotePath?: string,
  startPositionMs?: number,
): Promise<boolean> =>
  call('mobile_open_video_player', {
    url,
    title: title ?? null,
    remotePath: remotePath ?? null,
    startPositionMs: startPositionMs ?? null,
  });

/** 原生抽取的视频首帧封面信息。 */
export interface NativeVideoPoster {
  posterUrl: string;
  durationMs: number;
  width: number;
  height: number;
}

/** 获取或抽取视频首帧静态封面（仅 Android 原生宿主有效）。 */
export const mobileVideoPoster = (
  url: string,
  remotePath?: string,
): Promise<NativeVideoPoster | null> =>
  call('mobile_video_poster', {
    url,
    remotePath: remotePath ?? null,
  });

/** 原生文本输入弹窗配置。 */
export interface NativeInputDialogSpec {
  title: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

/** 打开原生全屏相机二维码扫码器。 */
export const mobileScanQrCode = (): Promise<string | null> => call('mobile_scan_qr_code');

/** 弹出原生文本输入对话框；取消返回 null。 */
export const mobileShowInputDialog = (spec: NativeInputDialogSpec): Promise<string | null> =>
  call('mobile_show_input_dialog', { spec });

/** 显示原生底部 Snackbar（可选单个操作按钮，点击操作按钮返回 true）。 */
export const mobileShowSnackbar = (message: string, actionLabel?: string): Promise<boolean> =>
  call('mobile_show_snackbar', { message, actionLabel: actionLabel ?? null });

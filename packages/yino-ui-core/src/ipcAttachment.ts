import { BRIDGE_PORT, call, isDesktopHost } from './backend';
import { getHostBridge } from './hostBridge';

/** 已下载到本地的附件元数据。 */
export interface DownloadedAttachment {
  remotePath: string;
  localPath: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
  downloadedAtMs: number;
}

/** 已下载附件缓存统计。 */
export interface AttachmentCacheStats {
  fileCount: number;
  totalBytes: number;
  items: DownloadedAttachment[];
}

/** 清空已下载附件缓存回执。 */
export interface AttachmentCacheClearResult {
  removedCount: number;
  freedBytes: number;
}

/** 打开已下载附件的结构化回执。 */
export interface AttachmentOpenOutcome {
  action: 'opened' | 'preview' | 'redownload' | 'deleted' | 'saved' | 'shared' | 'cancelled' | 'missing';
  status: string;
  message: string;
}

/** 取一张附件图片的可渲染地址：Tauri 宿主走 IPC 数据地址，调试桥走字节路由。 */
export async function attachmentSource(path: string): Promise<string> {
  const bridge = getHostBridge();
  return bridge !== null || isDesktopHost()
    ? call('attachment_preview', { path })
    : `http://127.0.0.1:${BRIDGE_PORT}/attachment/${encodeURIComponent(path)}`;
}

/** 云档案下的媒体播放地址；本机档案返回 null，由桌面自定义协议接管。 */
export const attachmentMediaUrl = (path: string): Promise<string | null> =>
  call('attachment_media_url', { path });

/** 移动端原生下载主机附件到应用私有持久目录，返回本地元数据。 */
export const downloadAttachment = (
  path: string,
  fileName?: string,
): Promise<DownloadedAttachment> => call('mobile_download_attachment', { path, fileName });

/** 取消正在进行的移动端附件下载。 */
export const cancelAttachmentDownload = (path: string): Promise<void> =>
  call('mobile_cancel_attachment_download', { path });

/** 批量查询远端附件的本地已下载状态。 */
export const attachmentDownloadStatus = (
  paths: string[],
): Promise<Record<string, DownloadedAttachment>> =>
  call('mobile_attachment_status', { paths });

/** 打开已下载附件（默认弹出方案 A 原生 Material 3 选择打开方式操作单）。 */
export const openDownloadedAttachment = (
  path: string,
  mode?: string,
  canPreviewText?: boolean,
): Promise<AttachmentOpenOutcome> =>
  call('mobile_open_attachment', { path, mode: mode ?? null, canPreviewText: canPreviewText ?? false });

/** 删除单个已下载附件副本。 */
export const deleteDownloadedAttachment = (path: string): Promise<boolean> =>
  call('mobile_delete_downloaded_attachment', { path });

/** 读取已下载附件缓存占用统计。 */
export const attachmentCacheStats = (): Promise<AttachmentCacheStats> =>
  call('mobile_attachment_cache_stats');

/** 一键清空全部已下载附件缓存。 */
export const clearAttachmentCache = (): Promise<AttachmentCacheClearResult> =>
  call('mobile_clear_attachment_cache');

/** 桌面端原生另存为：把正文图片、音视频或附件保存到用户选择的路径，取消返回 null。 */
export const saveAttachmentAs = (
  source: string,
  suggestedName?: string,
): Promise<string | null> =>
  call('attachment_save_as', { source, suggestedName: suggestedName ?? null });

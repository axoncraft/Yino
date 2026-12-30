import {
  attachmentDownloadStatus,
  type DownloadedAttachment,
} from '../../ipcAttachment';

/*
 * 移动端已下载附件状态共享缓存。
 *
 * 同一会话内多张附件卡片共用这份缓存，首次查询按微任务合并批量 IPC；
 * 在「设置 › 系统设置」一键清理缓存时通知全部已挂载卡片立刻切回「下载」态。
 */

const cache = new Map<string, DownloadedAttachment | null>();
const listeners = new Set<() => void>();
const pendingPaths = new Set<string>();
let flushScheduled = false;
let pendingApkInstallPath: string | null = null;

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeAttachmentDownloads(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readCachedAttachment(path: string): DownloadedAttachment | null | undefined {
  return cache.get(path);
}

export function markAttachmentDownloaded(path: string, entry: DownloadedAttachment): void {
  cache.set(path, entry);
  notify();
}

export function markAttachmentDeleted(path: string): void {
  cache.set(path, null);
  notify();
}

export function notifyAttachmentCacheCleared(): void {
  for (const key of cache.keys()) {
    cache.set(key, null);
  }
  notify();
}

/** 切换远端主机档案时清空本地状态缓存，避免沿用旧档案的已下载记录。 */
export function resetAttachmentDownloadsCache(): void {
  cache.clear();
  pendingPaths.clear();
  notify();
}

export function requestAttachmentStatus(path: string): void {
  if (path.length === 0 || cache.has(path)) return;
  pendingPaths.add(path);
  if (flushScheduled) return;
  flushScheduled = true;
  queueMicrotask(() => {
    flushScheduled = false;
    const batch = Array.from(pendingPaths);
    pendingPaths.clear();
    if (batch.length === 0) return;
    void attachmentDownloadStatus(batch)
      .then((found) => {
        for (const item of batch) {
          cache.set(item, found[item] ?? null);
        }
        notify();
      })
      .catch(() => {
        // 查询失败不阻塞卡片显示为「下载」态。
      });
  });
}

/** 登记因缺少「安装未知应用」权限而暂停的 APK 路径，回到前台后自动续装。 */
export function rememberPendingApkInstall(path: string | null): void {
  pendingApkInstallPath = path;
}

export function takePendingApkInstall(): string | null {
  const value = pendingApkInstallPath;
  pendingApkInstallPath = null;
  return value;
}

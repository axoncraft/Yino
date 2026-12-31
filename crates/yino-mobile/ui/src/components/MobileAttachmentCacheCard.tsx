import React, { useCallback, useEffect, useState } from 'react';
import {
  attachmentCacheStats,
  clearAttachmentCache,
  type AttachmentCacheStats,
} from '@yino/ui-core/ipcAttachment';
import {
  isMobileNativeHost,
  mobileShowConfirmDialog,
  mobileShowToast,
} from '@yino/ui-core/ipcMobileNative';
import { notifyAttachmentCacheCleared } from '@yino/ui-core/components/conversation/attachmentDownloads';
import { Button } from '@yino/ui-core/components/ui/controls';
import { Text } from '@yino/ui-core/components/ui/surfaces';
import { TrashIcon } from '@yino/ui-core/icons';
import { triggerHaptic } from '../layout/nativeBridge';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 移动端「设置 › 系统设置」里的已下载附件缓存管理卡片。 */
export const MobileAttachmentCacheCard: React.FC = () => {
  const [stats, setStats] = useState<AttachmentCacheStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      setStats(await attachmentCacheStats());
    } catch {
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isMobileNativeHost()) return;
    void loadStats();
  }, [loadStats]);

  if (!isMobileNativeHost()) {
    return null;
  }

  const handleClear = async (): Promise<void> => {
    if (clearing || stats === null || stats.fileCount === 0) return;
    triggerHaptic('selection');
    const confirmed = await mobileShowConfirmDialog({
      title: '清理已下载附件',
      message: `将删除本地保存的 ${stats.fileCount} 个附件（共 ${formatBytes(stats.totalBytes)}）。不会影响你已导出到系统下载目录的副本，之后需要时可随时重新下载。`,
      confirmLabel: '清理全部',
      cancelLabel: '取消',
      danger: true,
    }).catch(() => false);
    if (!confirmed) return;

    setClearing(true);
    try {
      await clearAttachmentCache();
      notifyAttachmentCacheCleared();
      await loadStats();
    } catch (error) {
      const msg = error instanceof Error ? error.message : '清理附件缓存失败';
      void mobileShowToast(msg);
    } finally {
      setClearing(false);
    }
  };

  const count = stats?.fileCount ?? 0;
  const totalBytes = stats?.totalBytes ?? 0;

  return (
    <div className="space-y-1.5">
      <div className="rounded-[14px] bg-surface hairline border-border-hairline px-3.5 py-3 flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Text size="sm" className="block">
            已下载附件
          </Text>
          <Text tone="tertiary" size="xs" className="block tabular-nums">
            {loading
              ? '正在统计占用…'
              : count > 0
                ? `${count} 个文件 · ${formatBytes(totalBytes)}`
                : '暂无本地附件'}
          </Text>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 min-h-[40px] text-danger mobile-pressable"
          disabled={clearing || loading || count === 0}
          onClick={() => void handleClear()}
        >
          <TrashIcon size={14} />
          {clearing ? '清理中…' : '清理'}
        </Button>
      </div>
      <Text tone="tertiary" size="micro" className="block px-2">
        清理后对话里的附件恢复为「下载」状态，不会删除已导出到系统 Download/Yino 的副本。
      </Text>
    </div>
  );
};

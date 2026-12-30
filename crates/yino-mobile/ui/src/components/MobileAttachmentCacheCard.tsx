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
import { Panel, Text } from '@yino/ui-core/components/ui/surfaces';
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
    <Panel clip className="p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <Text size="sm" strong className="block">
            已下载附件
          </Text>
          <Text tone="secondary" size="xs" className="block tabular-nums">
            {loading
              ? '正在统计占用…'
              : count > 0
                ? `共 ${count} 个文件 · 占用 ${formatBytes(totalBytes)}`
                : '暂无本地已下载附件'}
          </Text>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 min-h-[40px] mobile-pressable"
          disabled={clearing || loading || count === 0}
          onClick={() => void handleClear()}
        >
          <TrashIcon size={14} />
          {clearing ? '清理中…' : '一键清理'}
        </Button>
      </div>
      <Text tone="tertiary" size="micro" className="block">
        清理后对话里的附件卡片将恢复为「下载」状态，不会删除已主动导出到系统 Download/Yino 的副本。
      </Text>
    </Panel>
  );
};

import React, { useEffect } from 'react';
import { TrashIcon } from '../../icons';
import { isDesktopHost } from '../../backend';
import type { MemoryRecord } from '../../memoryTypes';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/overlays';
import { MemoryDetailActions, MemoryDetailContent, type MemoryDetailRenderProps } from './MemoryDetailContent';
import { actionLabels, memoryTitle, type RegisterBack } from './memoryModel';

export const MemoryDetailDialog: React.FC<MemoryDetailRenderProps> = (props) => (
  <Dialog open title="记忆详情" onClose={props.onClose} size="lg">
    <MemoryDetailContent {...props} key={props.memoryId} />
    <MemoryDetailActions {...props} />
  </Dialog>
);

export interface Confirmation {
  record: MemoryRecord;
  action: 'forget' | 'remove';
}

export const MemoryConfirmation: React.FC<Confirmation & {
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
  registerBack?: RegisterBack;
}> = ({ record, action, busy, error, onClose, onConfirm, registerBack }) => {
  const hasTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const useMobileNative = !isDesktopHost() && hasTauri;
  const [fallbackOpen, setFallbackOpen] = React.useState(!useMobileNative);
  useEffect(() => {
    if (!useMobileNative) return undefined;
    let cancelled = false;
    void import('../../ipcMobileNative').then(async ({ mobileShowConfirmDialog }) => {
      const desc =
        action === 'forget'
          ? '移入回收站，立即退出列表、搜索和对话召回。'
          : '将从磁盘永久删除这条记忆，不经过回收站，操作不可恢复。';
      const decided = await mobileShowConfirmDialog({
        title: `确认${actionLabels[action]}这条记忆？`,
        message: `${memoryTitle(record)}\n${record.relativePath ? `${record.relativePath}\n` : ''}${desc}`,
        confirmLabel: actionLabels[action],
        cancelLabel: '取消',
        danger: true,
      });
      if (cancelled) return;
      if (decided) onConfirm();
      else onClose();
    }).catch(() => {
      if (!cancelled) setFallbackOpen(true);
    });
    return () => {
      cancelled = true;
    };
  }, [useMobileNative]);
  useEffect(() => {
    if (error !== null && error.length > 0) {
      setFallbackOpen(true);
    }
  }, [error]);
  useEffect(() => registerBack?.(() => {
    if (!busy) onClose();
    return true;
  }), [registerBack, busy, onClose]);
  if (!fallbackOpen) return null;
  return (
    <ConfirmDialog
      open
      title={`确认${actionLabels[action]}这条记忆？`}
      description={
        action === 'forget'
          ? '移入回收站，立即退出列表、搜索和对话召回。'
          : '将从磁盘永久删除这条记忆，不经过回收站，操作不可恢复。'
      }
      subject={record.relativePath ? `${memoryTitle(record)}\n${record.relativePath}` : memoryTitle(record)}
      tone="danger"
      icon={<TrashIcon size={16} />}
      confirmLabel={actionLabels[action]}
      busyLabel="处理中"
      cancelLabel="取消"
      busy={busy}
      error={error}
      onClose={() => { if (!busy) onClose(); }}
      onConfirm={onConfirm}
    />
  );
};

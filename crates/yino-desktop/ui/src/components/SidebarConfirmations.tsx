import React from 'react';
import type { SessionItem, WorkspaceItem } from '@yino/ui-core/types';
import type { SessionRuntimeFacts } from '@yino/ui-core/conversation/runtimeFacts';
import { Text } from '@yino/ui-core/components/ui/surfaces';
import { ConfirmDialog } from '@yino/ui-core/components/ui/ConfirmDialog';
import { TrashIcon } from '@yino/ui-core/icons';

/*
 * 侧栏的两个二次确认：归档正在运行的会话、移除一个工作区。
 *
 * 两个确认都把「按下之后会发生什么、不会发生什么」写在同一屏里：
 * 归档不停任务、移除不动磁盘文件。统一走主题化的 `ConfirmDialog`。
 */

export interface ArchiveSessionDialogProps {
  /** 待归档的会话；为空表示没有弹窗。 */
  session: SessionItem | null;
  /** 当前会话的运行时事实，用来摆出还在跑什么。 */
  runtime: SessionRuntimeFacts | null;
  /** 正在停止。 */
  stopping: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

/** 归档正在运行的会话：先停掉本轮与派生的子任务，再归档。 */
export const ArchiveSessionDialog: React.FC<ArchiveSessionDialogProps> = ({
  session,
  runtime,
  stopping,
  onClose,
  onConfirm,
}) => (
  <ConfirmDialog
    open={session !== null}
    onClose={onClose}
    onConfirm={onConfirm}
    title="归档正在运行的会话？"
    tone="warning"
    description="这个会话正在运行，归档不会让它自己停下来："
    confirmLabel="停止并归档"
    busyLabel="正在停止"
    cancelLabel="取消"
    busy={stopping}
    hint={session?.title ?? ''}
  >
    <ul className="space-y-1">
      {runtime?.turnRunning === true && (
        <li className="text-meta text-text-secondary">主轮仍在推进</li>
      )}
      {(runtime?.activeSubagents ?? 0) > 0 && (
        <li className="text-meta text-text-secondary">
          进行中的子代理 {runtime?.activeSubagents} 个
        </li>
      )}
      {(runtime?.activeJobs ?? 0) > 0 && (
        <li className="text-meta text-text-secondary">
          进行中的后台任务 {runtime?.activeJobs} 个
        </li>
      )}
    </ul>
    <Text size="meta" tone="tertiary" className="mt-2 block">
      确认后会先停止本轮及其派生的子任务，再把这个会话移出列表。
    </Text>
  </ConfirmDialog>
);

export interface RemoveWorkspaceDialogProps {
  /** 待移除的工作区；为空表示没有弹窗。 */
  workspace: WorkspaceItem | null;
  /** 正在移除。 */
  removing: boolean;
  /** 这个工作区里还有会话在跑（移除不会让它停下来）。 */
  busy: boolean;
  /** 用户正看着它下面的会话（移除后回到首屏）。 */
  viewed: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

/** 移除工作区：只是取消登记，磁盘上的文件一个都不动。 */
export const RemoveWorkspaceDialog: React.FC<RemoveWorkspaceDialogProps> = ({
  workspace,
  removing,
  busy,
  viewed,
  onClose,
  onConfirm,
}) => (
  <ConfirmDialog
    open={workspace !== null}
    onClose={onClose}
    onConfirm={onConfirm}
    title="移除工作区？"
    tone={busy ? 'warning' : 'danger'}
    icon={busy ? undefined : <TrashIcon size={16} />}
    description={`只把「${workspace?.name ?? ''}」移出侧栏登记，磁盘上的文件一个都不动。`}
    subject={workspace?.path ?? null}
    confirmLabel="移除"
    busyLabel="正在移除"
    cancelLabel="取消"
    busy={removing}
  >
    {(busy || viewed) && (
      <ul className="space-y-1">
        {busy && <li className="text-meta text-gold-ink">里面有会话正在运行，移除不会让它停下来</li>}
        {viewed && <li className="text-meta text-text-secondary">你正在看它下面的会话，移除后回到首屏</li>}
      </ul>
    )}
    <Text size="meta" tone="tertiary" className="mt-2 block">
      想再看到它时，用侧栏的「添加工作区」重新选中同一个目录即可。
    </Text>
  </ConfirmDialog>
);

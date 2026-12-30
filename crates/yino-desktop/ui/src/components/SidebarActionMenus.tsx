import React from 'react';
import * as ipc from '@yino/ui-core/ipc';
import {
  ArchiveIcon,
  CopyIcon,
  EditIcon,
  FolderIcon,
  IconNewChat,
  MoreIcon,
  OpenInAppIcon,
  PinFillIcon,
  PinIcon,
  TrashIcon,
} from '@yino/ui-core/icons';
import type { SessionItem, WorkspaceItem } from '@yino/ui-core/types';
import { IconButton } from '@yino/ui-core/components/ui/controls';
import { Dropdown, MenuItem, MenuSeparator } from '@yino/ui-core/components/ui/overlays';

/*
 * 侧栏行级操作浮层：工作区与会话 `...` 按钮统一使用素宣/曜石主题化圆角浮层
 * （桌面端右键菜单继续走系统原生菜单，工具栏按钮与工作台保持一体质感）。
 */

const POPOVER_SURFACE =
  'visible bg-surface rounded-[14px] shadow-menu hairline border-border-hairline popover-up-in';

export interface WorkspaceActionMenuProps {
  workspace: WorkspaceItem;
  onOpenChange: (open: boolean) => void;
  onCreateSession: () => void;
  onRemove: () => void;
}

export const WorkspaceActionMenu: React.FC<WorkspaceActionMenuProps> = ({
  workspace,
  onOpenChange,
  onCreateSession,
  onRemove,
}) => (
  <Dropdown
    align="end"
    closeOnSelect
    onOpenChange={onOpenChange}
    surfaceClassName={POPOVER_SURFACE}
    menuClassName="w-[236px] p-1.5"
    trigger={({ toggle, open }) => (
      <IconButton
        label="工作区操作"
        className={open ? 'bg-hover text-text-primary' : ''}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
      >
        <MoreIcon size={14} />
      </IconButton>
    )}
  >
    <div className="mb-1 rounded-[10px] bg-surface-sunken/75 hairline border-border-hairline/70 px-2.5 py-2">
      <div className="flex items-center gap-1.5 min-w-0">
        <FolderIcon size={14} className="shrink-0 text-text-link" />
        <span className="flex-1 min-w-0 truncate text-row font-medium text-text-primary">
          {workspace.name}
        </span>
        {workspace.active ? (
          <span className="shrink-0 rounded-full bg-focus-soft px-1.5 py-0.5 text-2xs font-medium text-text-link">
            当前
          </span>
        ) : (
          <span className="shrink-0 text-2xs text-text-tertiary tabular-nums">
            {workspace.sessions.length} 会话
          </span>
        )}
      </div>
      {workspace.path.length > 0 && (
        <div
          className="mt-0.5 truncate font-mono text-micro text-text-tertiary"
          title={workspace.path}
        >
          {workspace.path}
        </div>
      )}
    </div>

    <MenuItem icon={<IconNewChat size={14} />} onSelect={onCreateSession}>
      新建会话
    </MenuItem>
    {workspace.path.length > 0 && (
      <>
        <MenuItem
          icon={<OpenInAppIcon size={14} />}
          onSelect={() => {
            void ipc.openWorkspaceFile(workspace.path, '.').catch(() => undefined);
          }}
        >
          打开所在目录
        </MenuItem>
        <MenuItem
          icon={<CopyIcon size={14} />}
          onSelect={() => {
            void ipc.clipboardWriteText(workspace.path).catch(() => undefined);
          }}
        >
          复制目录路径
        </MenuItem>
      </>
    )}
    {workspace.removable && (
      <>
        <MenuSeparator />
        <MenuItem danger icon={<TrashIcon size={14} />} onSelect={onRemove}>
          移除工作区
        </MenuItem>
      </>
    )}
  </Dropdown>
);

export interface SessionActionMenuProps {
  session: SessionItem;
  onOpenChange: (open: boolean) => void;
  onTogglePin: () => void;
  onRename: () => void;
  onToggleArchive: () => void;
}

export const SessionActionMenu: React.FC<SessionActionMenuProps> = ({
  session,
  onOpenChange,
  onTogglePin,
  onRename,
  onToggleArchive,
}) => (
  <Dropdown
    align="end"
    closeOnSelect
    onOpenChange={onOpenChange}
    surfaceClassName={POPOVER_SURFACE}
    menuClassName="w-[208px] p-1.5"
    trigger={({ toggle, open }) => (
      <IconButton
        label="会话操作"
        className={open ? 'bg-hover text-text-primary' : ''}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
      >
        <MoreIcon size={14} />
      </IconButton>
    )}
  >
    <div className="mb-1 rounded-[10px] bg-surface-sunken/70 hairline border-border-hairline/70 px-2.5 py-1.5">
      <div className="truncate text-meta font-medium text-text-primary" title={session.title}>
        {session.title}
      </div>
      <div className="flex items-center gap-1.5 text-2xs text-text-tertiary tabular-nums">
        <span className="shrink-0">共 {session.interaction_count} 轮对话</span>
        {session.id.length > 0 && (
          <span className="min-w-0 truncate font-mono opacity-80" title={session.id}>
            · {session.id}
          </span>
        )}
      </div>
    </div>

    {!session.draft && (
      <MenuItem
        icon={session.pinned ? <PinFillIcon size={14} /> : <PinIcon size={14} />}
        onSelect={onTogglePin}
      >
        {session.pinned ? '取消置顶' : '置顶会话'}
      </MenuItem>
    )}
    <MenuItem icon={<EditIcon size={14} />} onSelect={onRename}>
      重命名
    </MenuItem>
    <MenuSeparator />
    <MenuItem
      icon={<CopyIcon size={14} />}
      onSelect={() => {
        void ipc.clipboardWriteText(session.title).catch(() => undefined);
      }}
    >
      复制会话名称
    </MenuItem>
    {session.id.length > 0 && (
      <MenuItem
        icon={<CopyIcon size={14} />}
        onSelect={() => {
          void ipc.clipboardWriteText(session.id).catch(() => undefined);
        }}
      >
        复制会话 ID
      </MenuItem>
    )}
    {!session.draft && (
      <>
        <MenuSeparator />
        <MenuItem icon={<ArchiveIcon size={14} />} onSelect={onToggleArchive}>
          {session.archived ? '取消归档' : '归档会话'}
        </MenuItem>
      </>
    )}
  </Dropdown>
);

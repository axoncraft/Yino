import React, { useCallback, useMemo, useState } from 'react';
import type { ProfileView } from '@yino/ui-core/connectionTypes';
import * as ipc from '@yino/ui-core/ipc';
import type { SessionItem, WorkspaceItem } from '@yino/ui-core/types';
import { Button, IconButton, Input } from '@yino/ui-core/components/ui/controls';
import { Banner, Text } from '@yino/ui-core/components/ui/surfaces';
import { ViewOptionsMenu, type ArchivedFilter } from '@yino/ui-core/components/ViewOptionsMenu';
import { useGroupMode } from '@yino/ui-core/sessionGrouping';
import { MobileBottomSheet } from './MobileBottomSheet';
import { MobileSessionList, filterMobileWorkspaces } from './MobileSessionList';
import { isVersionSkipped, useMobileUpdate } from './mobileUpdate';
import {
  isMobileNativeHost,
  mobileShowActionSheet,
  mobileShowConfirmDialog,
} from '@yino/ui-core/ipcMobileNative';
import { triggerHaptic } from '../layout/nativeBridge';
import {
  AlertCircleIcon,
  ArchiveIcon,
  YinoLogo,
  ChartIcon,
  ChecklistIcon,
  ClockIcon,
  CloseIcon,
  CopyIcon,
  MemoryBookIcon,
  EditIcon,
  IconCompose,
  PinIcon,
  RefreshIcon,
  SearchIcon,
  ServerLinkIcon,
  SettingsIcon,
  SlidersIcon,
} from '@yino/ui-core/icons';

export type MobileNavSection = 'chat' | 'automation' | 'goals' | 'memory' | 'usage' | 'settings';

export interface MobileNavDrawerProps {
  profiles: ProfileView[];
  activeProfileId: string | null;
  switchingId: string | null;
  onSwitchProfile: (profileId: string) => void;
  onOpenConnect: () => void;
  /** 打开主机切换与状态底单。 */
  onOpenHostSheet?: () => void;
  section: MobileNavSection;
  onSelectSection: (section: MobileNavSection) => void;
  /** 点击「对话」时回到会话首屏。 */
  onGoHome?: () => void;
  /** 打开全局弹窗搜索会话。 */
  onOpenSearch?: () => void;
  /** 归档当前打开会话时清空选中态。 */
  onClearSelection?: () => void;
  workspaces: WorkspaceItem[];
  selectedSessionId: string | null;
  /** 当前界面上正在实时运行中的会话标识（用于补足快照刷新间隔）。 */
  liveRunningSessionId?: string | null;
  onSelectSession: (workspace: WorkspaceItem, session: SessionItem) => void;
  onWorkspacesUpdated: (workspaces: WorkspaceItem[]) => void;
  onRefreshWorkspaces?: () => void;
  /** 与顶部新会话同一动作：直接复用工作区生命周期的新建会话流程。 */
  onCreateDraft: () => void;
  onCloseDrawer?: () => void;
}

const SECTION_ITEMS: Array<{ id: MobileNavSection; label: string; icon: React.ReactNode }> = [
  { id: 'chat', label: '新对话', icon: <IconCompose size={15} /> },
  { id: 'automation', label: '自动化任务', icon: <ClockIcon size={15} /> },
  { id: 'goals', label: '目标', icon: <ChecklistIcon size={15} /> },
  { id: 'memory', label: '记忆', icon: <MemoryBookIcon size={15} /> },
  { id: 'usage', label: '用量', icon: <ChartIcon size={15} /> },
];

const SettingsUpdateDot: React.FC = () => {
  const { result, phase, cancelling, skippedVersion } = useMobileUpdate();
  const skipped = isVersionSkipped(result, skippedVersion);
  const busy =
    phase === 'downloading' || phase === 'verifying' || phase === 'installing' || cancelling;
  if (
    result === null ||
    !result.update_available ||
    (result.download_url.length === 0 && result.proxy_available !== true) ||
    (skipped && !busy && phase !== 'ready' && phase !== 'waiting_permission')
  ) {
    return null;
  }
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-2 right-2 w-2 h-2 rounded-full bg-primary"
    />
  );
};

export const MobileNavDrawer: React.FC<MobileNavDrawerProps> = React.memo(({
  profiles: _profiles,
  activeProfileId: _activeProfileId,
  switchingId: _switchingId,
  onSwitchProfile: _onSwitchProfile,
  onOpenConnect,
  onOpenHostSheet,
  section,
  onSelectSection,
  onGoHome,
  onOpenSearch,
  onClearSelection,
  workspaces,
  selectedSessionId,
  liveRunningSessionId = null,
  onSelectSession,
  onWorkspacesUpdated,
  onRefreshWorkspaces,
  onCreateDraft,
  onCloseDrawer,
}) => {
  const [actionTarget, setActionTarget] = useState<{ ws: WorkspaceItem; session: SessionItem } | null>(null);
  const [renameText, setRenameText] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [workspaceAction, setWorkspaceAction] = useState<WorkspaceItem | null>(null);
  const [groupBy, setGroupBy] = useGroupMode();
  const [archivedFilter, setArchivedFilter] = useState<ArchivedFilter>('hide');

  const filteredWorkspaces = useMemo(
    () => filterMobileWorkspaces(workspaces, archivedFilter, selectedSessionId),
    [workspaces, archivedFilter, selectedSessionId],
  );

  const totalVisibleSessions = useMemo(
    () => filteredWorkspaces.reduce((sum, ws) => sum + ws.sessions.length, 0),
    [filteredWorkspaces],
  );

  const sectionTitle =
    groupBy === 'status'
      ? `会话状态 (${totalVisibleSessions})`
      : groupBy === 'flat'
        ? `会话 (${totalVisibleSessions})`
        : `工作区与会话 (${workspaces.length})`;

  const openSessionSheet = useCallback((ws: WorkspaceItem, session: SessionItem): void => {
    triggerHaptic('long_press');
    setActionError(null);
    setRenameText(session.title);
    setActionTarget({ ws, session });
  }, []);

  const applyCreatedDraft = useCallback(
    (workspaceId: string, updated: WorkspaceItem[]): void => {
      onWorkspacesUpdated(updated);
      const nextWs = updated.find((w) => w.id === workspaceId);
      const newest = nextWs?.sessions.find((s) => s.draft) ?? nextWs?.sessions[0];
      if (nextWs !== undefined && newest !== undefined) {
        onSelectSession(nextWs, newest);
      }
      onSelectSection('chat');
      onCloseDrawer?.();
    },
    [onWorkspacesUpdated, onSelectSession, onSelectSection, onCloseDrawer],
  );

  const handleNewDraft = useCallback(
    async (workspaceId: string): Promise<void> => {
      setActionError(null);
      setBusyAction(true);
      try {
        const updated = await ipc.createSessionDraft(workspaceId);
        applyCreatedDraft(workspaceId, updated);
      } catch (caught: unknown) {
        setActionError(caught instanceof Error ? caught.message : '新建会话草稿失败');
      } finally {
        setBusyAction(false);
      }
    },
    [applyCreatedDraft],
  );

  const handleSelectSessionFromList = useCallback(
    (ws: WorkspaceItem, session: SessionItem): void => {
      onSelectSession(ws, session);
      onSelectSection('chat');
      onCloseDrawer?.();
    },
    [onSelectSession, onSelectSection, onCloseDrawer],
  );

  const handleNewDraftFromList = useCallback(
    (workspaceId: string): void => {
      void handleNewDraft(workspaceId);
    },
    [handleNewDraft],
  );

  const handleRename = async (): Promise<void> => {
    if (actionTarget === null) return;
    const trimmed = renameText.trim();
    if (trimmed.length === 0) return;
    setBusyAction(true);
    setActionError(null);
    try {
      const updated = await ipc.renameSession(actionTarget.session.id, trimmed);
      onWorkspacesUpdated(updated);
      setActionTarget(null);
    } catch (caught: unknown) {
      setActionError(caught instanceof Error ? caught.message : '重命名失败');
    } finally {
      setBusyAction(false);
    }
  };

  const handleTogglePin = async (): Promise<void> => {
    if (actionTarget === null) return;
    setBusyAction(true);
    setActionError(null);
    try {
      const updated = await ipc.setSessionPinned(actionTarget.session.id, !actionTarget.session.pinned);
      onWorkspacesUpdated(updated);
      setActionTarget(null);
    } catch (caught: unknown) {
      setActionError(caught instanceof Error ? caught.message : '更新置顶状态失败');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleArchive = async (): Promise<void> => {
    if (actionTarget === null) return;
    const nextArchived = !actionTarget.session.archived;
    const targetId = actionTarget.session.id;
    setBusyAction(true);
    setActionError(null);
    try {
      const updated = await ipc.setSessionArchived(targetId, nextArchived);
      onWorkspacesUpdated(updated);
      if (nextArchived && targetId === selectedSessionId) {
        onClearSelection?.();
      }
      setActionTarget(null);
    } catch (caught: unknown) {
      setActionError(caught instanceof Error ? caught.message : nextArchived ? '归档失败' : '取消归档失败');
    } finally {
      setBusyAction(false);
    }
  };
  const openWorkspaceSheet = useCallback(
    (ws: WorkspaceItem): void => {
      triggerHaptic('long_press');
      if (isMobileNativeHost()) {
        void mobileShowConfirmDialog({
          title: `移除工作区「${ws.name}」`,
          message: '移除只是把它从列表里拿掉，磁盘上的文件和远端会话都会保留；需要时重新添加即可。',
          confirmLabel: '移除工作区',
          cancelLabel: '取消',
          danger: true,
        })
          .then(async (confirmed) => {
            if (!confirmed) return;
            setBusyAction(true);
            try {
              const updated = await ipc.removeWorkspace(ws.id);
              onWorkspacesUpdated(updated);
              if (ws.sessions.some((item) => item.id === selectedSessionId)) {
                onClearSelection?.();
              }
            } finally {
              setBusyAction(false);
            }
          })
          .catch(() => undefined);
        return;
      }
      setActionError(null);
      setWorkspaceAction(ws);
    },
    [onClearSelection, onWorkspacesUpdated, selectedSessionId],
  );

  const handleRemoveWorkspace = async (): Promise<void> => {
    if (workspaceAction === null) return;
    const target = workspaceAction;
    setBusyAction(true);
    setActionError(null);
    try {
      const updated = await ipc.removeWorkspace(target.id);
      onWorkspacesUpdated(updated);
      if (target.sessions.some((item) => item.id === selectedSessionId)) {
        onClearSelection?.();
      }
      setWorkspaceAction(null);
    } catch (caught: unknown) {
      setActionError(caught instanceof Error ? caught.message : '移除工作区失败');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-sidebar">
      <div className="px-3.5 py-2.5 hairline-b border-border-hairline flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label="回到新对话首屏"
          onClick={() => {
            triggerHaptic('selection');
            onGoHome?.();
            onCloseDrawer?.();
          }}
          className="flex items-center gap-2 min-w-0 min-h-[44px] pr-2 rounded-lg text-left mobile-pressable"
        >
          <YinoLogo size={20} className="shrink-0" />
          <Text size="sm" strong className="truncate">
            Yino
          </Text>
        </button>
        {onCloseDrawer !== undefined && (
          <IconButton label="关闭导航抽屉" className="min-w-[44px] min-h-[44px]" onClick={onCloseDrawer}>
            <CloseIcon size={16} />
          </IconButton>
        )}
      </div>
      <div className="px-2.5 pt-2 pb-1 shrink-0 space-y-2">
        <div className="flex items-center gap-1.5">
          {onOpenSearch !== undefined && (
            <button
              type="button"
              aria-label="搜索对话"
              onClick={() => {
                triggerHaptic('selection');
                onCloseDrawer?.();
                onOpenSearch();
              }}
              className="flex-1 min-w-0 min-h-[44px] px-3 rounded-full bg-surface hairline border-border-hairline flex items-center gap-2 text-left text-text-placeholder hover:bg-hover transition-colors duration-100 mobile-pressable"
            >
              <SearchIcon size={14} className="shrink-0 text-text-tertiary" />
              <Text tone="tertiary" size="xs" className="truncate">
                搜索对话…
              </Text>
            </button>
          )}
          <Button
            variant="outline"
            size="md"
            shape="pill"
            className="shrink-0 min-h-[44px] mobile-pressable"
            onClick={onCreateDraft}
          >
            <IconCompose size={15} />
            新会话
          </Button>
        </div>
        {actionError !== null && (
          <Banner tone="danger" icon={<AlertCircleIcon size={14} />} title={actionError} />
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scroll-visible px-2.5 py-2 space-y-3">
        <div className="grid grid-cols-4 gap-1.5">
          {SECTION_ITEMS.filter((item) => item.id !== 'chat').map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  triggerHaptic('selection');
                  onSelectSection(item.id);
                  onCloseDrawer?.();
                }}
                className={`min-h-[48px] px-1 py-1.5 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors duration-100 mobile-pressable ${
                  active
                    ? 'bg-surface shadow-card hairline border-border text-text-primary'
                    : 'text-text-secondary hover:bg-hover'
                }`}
              >
                {item.icon}
                <Text size="micro" strong={active} className="leading-tight truncate max-w-full">
                  {item.label.replace('任务', '').replace('看板', '').replace('管理', '').replace('统计', '')}
                </Text>
              </button>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <div className="px-2 flex items-center justify-between gap-1">
            <Text tone="tertiary" size="micro" className="truncate">
              {sectionTitle}
            </Text>
            <div className="flex items-center gap-0.5 shrink-0">
              {isMobileNativeHost() ? (
                <IconButton
                  label="视图选项"
                  className={`w-8 h-8 ${
                    groupBy !== 'workspace' || archivedFilter !== 'hide'
                      ? 'bg-focus-soft text-text-link'
                      : ''
                  }`}
                  onClick={() => {
                    triggerHaptic('selection');
                    void mobileShowActionSheet({
                      title: '视图选项',
                      cancelLabel: '取消',
                      items: [
                        { id: 'group:workspace', label: '按工作区', section: '分组方式', selected: groupBy === 'workspace' },
                        { id: 'group:workspaceTree', label: '按工作区树', section: '分组方式', selected: groupBy === 'workspaceTree' },
                        { id: 'group:status', label: '按状态', section: '分组方式', selected: groupBy === 'status' },
                        { id: 'group:flat', label: '单列表', section: '分组方式', selected: groupBy === 'flat' },
                        { id: 'arch:hide', label: '隐藏已归档', section: '筛选会话', selected: archivedFilter === 'hide' },
                        { id: 'arch:show', label: '全部对话（显示已归档）', section: '筛选会话', selected: archivedFilter === 'show' },
                        { id: 'arch:only', label: '仅显示已归档', section: '筛选会话', selected: archivedFilter === 'only' },
                      ],
                    })
                      .then((choice) => {
                        if (choice === null) return;
                        if (choice.startsWith('group:')) {
                          setGroupBy(choice.slice('group:'.length) as typeof groupBy);
                        } else if (choice.startsWith('arch:')) {
                          setArchivedFilter(choice.slice('arch:'.length) as ArchivedFilter);
                        }
                      })
                      .catch(() => undefined);
                  }}
                >
                  <SlidersIcon size={13} />
                </IconButton>
              ) : (
                <ViewOptionsMenu
                  groupBy={groupBy}
                  archivedFilter={archivedFilter}
                  onGroupPick={setGroupBy}
                  onArchivedPick={setArchivedFilter}
                  triggerClassName="w-8 h-8"
                  iconSize={13}
                  highlightActive
                  closeOnSelect
                />
              )}
              {onRefreshWorkspaces !== undefined && (
                <IconButton
                  label="刷新工作区与会话"
                  className="w-8 h-8"
                  onClick={() => {
                    triggerHaptic('selection');
                    onRefreshWorkspaces();
                  }}
                >
                  <RefreshIcon size={13} />
                </IconButton>
              )}
            </div>
          </div>
          {workspaces.length === 0 && (
            <div className="px-2 py-2.5 rounded-lg bg-surface hairline border-border-hairline space-y-2">
              <Text tone="tertiary" size="xs" className="block">
                暂未获取到远端工作区与会话列表
              </Text>
              {onRefreshWorkspaces !== undefined && (
                <Button variant="outline" size="sm" className="w-full min-h-[44px]" onClick={onRefreshWorkspaces}>
                  <RefreshIcon size={13} />
                  立即同步
                </Button>
              )}
            </div>
          )}
        </div>

        <MobileSessionList
          groupBy={groupBy}
          archivedFilter={archivedFilter}
          workspaces={filteredWorkspaces}
          selectedSessionId={selectedSessionId}
          liveRunningSessionId={liveRunningSessionId}
          busyAction={busyAction}
          onSelectSession={handleSelectSessionFromList}
          onOpenSessionSheet={openSessionSheet}
          onOpenWorkspaceSheet={openWorkspaceSheet}
          onNewDraft={handleNewDraftFromList}
        />
      </div>

      <div className="h-[56px] px-2.5 hairline-t border-border-hairline flex items-center gap-1.5 shrink-0">
        <div className="flex-1 min-w-0" />
        <IconButton
          label="连接与主机"
          className="min-w-[44px] min-h-[44px] shrink-0 mobile-pressable"
          onClick={() => {
            triggerHaptic('selection');
            onCloseDrawer?.();
            (onOpenHostSheet ?? onOpenConnect)();
          }}
        >
          <ServerLinkIcon size={16} />
        </IconButton>
        <IconButton
          label="设置"
          className={`relative min-w-[44px] min-h-[44px] shrink-0 mobile-pressable ${
            section === 'settings' ? 'bg-surface shadow-card hairline border-border text-text-primary' : ''
          }`}
          onClick={() => {
            triggerHaptic('selection');
            onSelectSection('settings');
            onCloseDrawer?.();
          }}
        >
          <SettingsIcon size={16} />
          <SettingsUpdateDot />
        </IconButton>
      </div>

      <MobileBottomSheet
        open={actionTarget !== null}
        onClose={() => setActionTarget(null)}
        title={actionTarget?.session.title ?? '会话操作'}
      >
        {actionError !== null && (
          <Banner tone="danger" icon={<AlertCircleIcon size={14} />} title={actionError} />
        )}
        <div className="space-y-3 pb-2">
          <div className="flex items-center gap-2">
            <Input
              value={renameText}
              onChange={(event) => setRenameText(event.target.value)}
              placeholder="输入新的会话标题"
              className="flex-1 min-w-0 min-h-[48px]"
            />
            <Button
              variant="primary"
              size="md"
              className="shrink-0 min-h-[48px] mobile-pressable"
              disabled={busyAction || renameText.trim().length === 0}
              onClick={() => void handleRename()}
            >
              <EditIcon size={14} />
              重命名
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              size="md"
              className="min-h-[48px] mobile-pressable"
              onClick={() => {
                if (actionTarget === null) return;
                triggerHaptic('confirm');
                void ipc.clipboardWriteText(actionTarget.session.title).catch(() => undefined);
                setActionTarget(null);
              }}
            >
              <CopyIcon size={14} />
              复制会话名称
            </Button>
            <Button
              variant="outline"
              size="md"
              className="min-h-[48px] mobile-pressable"
              disabled={!actionTarget?.session.id}
              onClick={() => {
                if (actionTarget === null || !actionTarget.session.id) return;
                triggerHaptic('confirm');
                void ipc.clipboardWriteText(actionTarget.session.id).catch(() => undefined);
                setActionTarget(null);
              }}
            >
              <CopyIcon size={14} />
              复制会话 ID
            </Button>
          </div>
          <Button
            variant="outline"
            size="md"
            className="w-full min-h-[48px] mobile-pressable"
            disabled={busyAction}
            onClick={() => void handleTogglePin()}
          >
            <PinIcon size={14} />
            {actionTarget?.session.pinned ? '取消置顶' : '置顶会话'}
          </Button>
          <Button
            variant={actionTarget?.session.archived ? 'outline' : 'danger'}
            size="md"
            className="w-full min-h-[48px] mobile-pressable"
            disabled={busyAction}
            onClick={() => void handleToggleArchive()}
          >
            <ArchiveIcon size={14} />
            {actionTarget?.session.archived ? '取消归档' : '归档会话'}
          </Button>
        </div>
      </MobileBottomSheet>

      <MobileBottomSheet
        open={workspaceAction !== null}
        onClose={() => setWorkspaceAction(null)}
        title={workspaceAction?.name ?? '工作区操作'}
      >
        {actionError !== null && (
          <Banner tone="danger" icon={<AlertCircleIcon size={14} />} title={actionError} />
        )}
        <div className="space-y-3 pb-2">
          <Text tone="secondary" size="xs" className="block">
            移除只是把它从列表里拿掉，磁盘上的文件和远端会话都会保留；需要时重新添加即可。
          </Text>
          <Button
            variant="danger"
            size="md"
            className="w-full min-h-[48px] mobile-pressable"
            disabled={busyAction}
            onClick={() => void handleRemoveWorkspace()}
          >
            <CloseIcon size={14} />
            移除工作区
          </Button>
        </div>
      </MobileBottomSheet>
    </div>
  );
});

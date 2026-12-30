import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderIcon, IconNewChat } from '@yino/ui-core/icons';
import type { SessionItem, WorkspaceItem } from '@yino/ui-core/types';
import type { GroupMode, OrderMode } from '@yino/ui-core/components/ViewOptionsMenu';
import {
  buildWorkspaceTree,
  flattenWorkspaces,
  groupSessionsByStatus,
  type SessionStatusBucket,
  type SessionStatusGroup,
  type StatusSessionEntry,
} from '@yino/ui-core/sessionGrouping';
import { EmptyState, Text } from '@yino/ui-core/components/ui/surfaces';
import { ROW_TEXT_INDENT, SessionRow, StatusGroupRow, WorkspaceRow } from './SidebarRows';
import {
  computeDropHalf,
  computeReorderedSessionIds,
  isInteractiveDragTarget,
  shouldActivatePointerDrag,
} from './sessionReorder';

/*
 * 工作区与会话列表：同一份真实数据按四种分组方式呈现。
 * - 按工作区：工作区作为同级分组，可折叠；
 * - 按工作区树：路径互为祖先的工作区嵌套显示，子级缩进；
 * - 按状态：跨工作区按「活跃 / 待回复 / 已结束」三组可折叠展示；
 * - 单列表：不显示工作区分组，全部会话平铺成一张列表。
 * 一条车道就是一个真实 Yino 会话目录，标题与时间都来自磁盘真实数据。
 *
 * 行的几何与三态在 `SidebarRows` 里只有一份实现；这里只负责分组、拖拽与渐进分批展开。
 */

/** 折叠态下每个分组最初直接展示的车道条数。 */
const COLLAPSED_SESSION_LIMIT = 5;
/** 单列表最初展示的车道条数，避免超长会话列表一次性全量挂载 DOM。 */
const FLAT_INITIAL_LIMIT = 20;
/** 每次点击「展开更多」追加挂载的条数步长。 */
const PAGE_STEP = 20;

const EMPTY_CHILDREN = new Map<string, WorkspaceItem[]>();
const EMPTY_STATUS_GROUPS: SessionStatusGroup[] = [];
const EMPTY_FLAT_ENTRIES: StatusSessionEntry[] = [];

/** 读取工作区期间的骨架：与真实行同轴同高，探测完成后不会整块跳动。 */
const TreeSkeleton: React.FC<{ rows?: number }> = ({ rows = 4 }) => (
  <div role="status" aria-live="polite" className="space-y-0.5 pt-1 motion-safe:animate-pulse">
    <span className="sr-only">正在读取工作区</span>
    {Array.from({ length: rows }, (_, index) => (
      <div key={index} className="flex items-center gap-2 h-8" aria-hidden="true">
        <span className="shrink-0 w-6 h-6 flex items-center justify-center">
          <span className="w-3.5 h-3.5 rounded-xs bg-hover" />
        </span>
        <span
          className="block h-2.5 rounded-xs bg-hover"
          style={{ width: `${[68, 52, 76, 60][index % 4]}%` }}
        />
      </div>
    ))}
  </div>
);

interface WorkspaceTreeProps {
  /** 分组方式。 */
  groupBy: GroupMode;
  /** 排序方式；按状态分组时保持与视图菜单一致的排序口径。 */
  orderBy?: OrderMode;
  /** 真实工作区列表；按状态与单列表模式下汇总其中的车道。 */
  workspaces: WorkspaceItem[];
  /** 当前选中车道标识。 */
  activeSessionId: string;
  /** 有新结果的车道：车道标识到终态；点开即由外层清除。 */
  sessionMarks?: Record<string, string>;
  /** 展开状态表。 */
  expanded: Record<string, boolean>;
  /** 网关探测尚未完成：显示骨架而不是「没有工作区」。 */
  loading?: boolean;
  /**
   * 会话视图上报的实时在跑会话。
   *
   * 侧栏快照每 15 秒刷一次，刚起的一轮在下一份快照到达之前只有这里知道；
   * 不看它会与主区域的转圈、窗口标题的「运行中」自相矛盾。
   */
  liveRunningSessionId?: string | null;
  /** 折叠或展开工作区。 */
  onToggleWorkspace: (id: string) => void;
  /** 选中车道。 */
  onSelectSession: (workspaceId: string, sessionId: string) => void;
  /** 切换置顶。 */
  onTogglePin: (session: SessionItem) => void;
  /** 切换归档。 */
  onToggleArchive: (session: SessionItem) => void;
  /** 重命名车道。 */
  onRenameSession: (sessionId: string, title: string) => void;
  /** 保存重排后的完整车道顺序。 */
  onReorder: (workspaceId: string, orderedIds: string[]) => void;
  /** 在工作区内新建车道。 */
  onCreateSession: (workspaceId: string) => void;
  /** 移除已登记工作区。 */
  onRemoveWorkspace: (id: string) => void;
}

export const WorkspaceTree: React.FC<WorkspaceTreeProps> = ({
  groupBy,
  orderBy = 'updated',
  workspaces,
  activeSessionId,
  sessionMarks,
  expanded,
  loading = false,
  liveRunningSessionId = null,
  onToggleWorkspace,
  onSelectSession,
  onTogglePin,
  onToggleArchive,
  onRenameSession,
  onReorder,
  onCreateSession,
  onRemoveWorkspace,
}) => {
  const [visibleLimits, setVisibleLimits] = useState<Record<string, number>>({});
  const [statusExpanded, setStatusExpanded] = useState<Partial<Record<SessionStatusBucket, boolean>>>({});
  /** 正在拖拽的车道及其所属工作区。 */
  const [drag, setDrag] = useState<{ workspaceId: string; sessionId: string } | null>(null);
  /** 当前落点。 */
  const [dropAt, setDropAt] = useState<{ sessionId: string; half: 'before' | 'after' } | null>(null);
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const suppressClickRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    dragCleanupRef.current?.();
  }, []);

  /** 基于 Pointer Events 的同工作区会话拖拽重排（避免被 WebView2 原生文件拖放拦截）。 */
  const startPointerReorder = useCallback(
    (workspaceId: string, sessionId: string, event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || isInteractiveDragTarget(event.target)) return;
      dragCleanupRef.current?.();

      const startX = event.clientX;
      const startY = event.clientY;
      let active = false;
      let latestDrop: { sessionId: string; half: 'before' | 'after' } | null = null;

      const finish = (commit: boolean) => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleCancel);
        window.removeEventListener('keydown', handleKeyDown);
        dragCleanupRef.current = null;
        if (active) {
          document.body.style.cursor = '';
          document.body.style.userSelect = '';
          suppressClickRef.current = true;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
          if (commit && latestDrop !== null) {
            const workspace = workspacesRef.current.find((item) => item.id === workspaceId);
            if (workspace !== undefined) {
              const ids = workspace.sessions.map((item) => item.id);
              const next = computeReorderedSessionIds(
                ids,
                sessionId,
                latestDrop.sessionId,
                latestDrop.half,
              );
              if (next !== null) onReorderRef.current(workspaceId, next);
            }
          }
        }
        setDrag(null);
        setDropAt(null);
      };

      const handleMove = (moveEvent: PointerEvent) => {
        if (!active) {
          if (!shouldActivatePointerDrag(startX, startY, moveEvent.clientX, moveEvent.clientY)) {
            return;
          }
          active = true;
          document.body.style.cursor = 'grabbing';
          document.body.style.userSelect = 'none';
          setDrag({ workspaceId, sessionId });
        }
        const hit = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
        const row = hit instanceof Element ? hit.closest<HTMLElement>('[data-session-reorder-id]') : null;
        const targetId = row?.dataset.sessionReorderId;
        const targetWorkspace = row?.dataset.sessionReorderWorkspace;
        if (!row || !targetId || targetWorkspace !== workspaceId || targetId === sessionId) {
          if (latestDrop !== null) {
            latestDrop = null;
            setDropAt(null);
          }
          return;
        }
        const rect = row.getBoundingClientRect();
        const half = computeDropHalf(moveEvent.clientY, rect.top, rect.height);
        if (latestDrop?.sessionId !== targetId || latestDrop.half !== half) {
          latestDrop = { sessionId: targetId, half };
          setDropAt(latestDrop);
        }
      };

      const handleUp = () => finish(true);
      const handleCancel = () => finish(false);
      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          finish(false);
        }
      };

      dragCleanupRef.current = () => finish(false);
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleCancel);
      window.addEventListener('keydown', handleKeyDown);
    },
    [],
  );

  /** 树形分组的父子关系：父级取路径上最长的已登记祖先。 */
  const tree = useMemo(
    () =>
      groupBy === 'workspaceTree'
        ? buildWorkspaceTree(workspaces)
        : { children: EMPTY_CHILDREN, roots: workspaces },
    [groupBy, workspaces],
  );

  const statusGroups = useMemo(
    () =>
      groupBy === 'status'
        ? groupSessionsByStatus(workspaces, { sessionMarks, liveRunningSessionId, orderBy })
        : EMPTY_STATUS_GROUPS,
    [groupBy, workspaces, sessionMarks, liveRunningSessionId, orderBy],
  );

  const flatEntries = useMemo(
    () => (groupBy === 'flat' ? flattenWorkspaces(workspaces, orderBy) : EMPTY_FLAT_ENTRIES),
    [groupBy, workspaces, orderBy],
  );

  const renderSessionRow = (
    workspace: WorkspaceItem,
    session: SessionItem,
    options?: { draggable?: boolean; showWorkspace?: boolean },
  ) => {
    const draggable = options?.draggable === true;
    const showWorkspace = options?.showWorkspace === true;
    return (
      <SessionRow
        key={session.id}
        session={session}
        selected={session.id === activeSessionId}
        activity={sessionMarks?.[session.id]}
        workspaceName={showWorkspace ? workspace.name : undefined}
        workspaceId={workspace.id}
        reorderable={draggable}
        onReorderPointerDown={
          draggable ? (event) => startPointerReorder(workspace.id, session.id, event) : undefined
        }
        onSelect={() => {
          if (suppressClickRef.current) return;
          onSelectSession(workspace.id, session.id);
        }}
        onTogglePin={() => onTogglePin(session)}
        onToggleArchive={() => onToggleArchive(session)}
        onRename={(title) => onRenameSession(session.id, title)}
        dragging={draggable && drag?.sessionId === session.id}
        liveRunning={session.id === liveRunningSessionId}
        dropHint={
          draggable && dropAt?.sessionId === session.id && drag !== null && drag.sessionId !== session.id
            ? dropAt.half
            : 'none'
        }
      />
    );
  };

  const renderPaginationControls = (key: string, totalCount: number, initialLimit: number) => {
    const limit = visibleLimits[key] ?? initialLimit;
    const hiddenCount = Math.max(0, totalCount - limit);
    const expanded = limit > initialLimit && totalCount > initialLimit;
    if (hiddenCount === 0 && !expanded) return null;

    return (
      <div className={`flex items-center gap-3 py-1 ${ROW_TEXT_INDENT}`}>
        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setVisibleLimits((previous) => ({
                ...previous,
                [key]: (previous[key] ?? initialLimit) + PAGE_STEP,
              }));
            }}
            className="text-left"
          >
            <Text tone="tertiary" size="meta" className="hover:text-text-primary">
              {hiddenCount <= PAGE_STEP
                ? `展开其余 ${hiddenCount} 个会话`
                : `展开更多 ${PAGE_STEP} 个（剩余 ${hiddenCount} 个）`}
            </Text>
          </button>
        )}
        {expanded && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setVisibleLimits((previous) => {
                const next = { ...previous };
                delete next[key];
                return next;
              });
            }}
            className="text-left"
          >
            <Text tone="tertiary" size="meta" className="hover:text-text-primary">
              收起会话
            </Text>
          </button>
        )}
      </div>
    );
  };

  const renderSessions = (workspace: WorkspaceItem) => {
    const limit = visibleLimits[workspace.id] ?? COLLAPSED_SESSION_LIMIT;
    const sessions = workspace.sessions.slice(0, limit);

    return (
      <div className="space-y-0.5 pb-1">
        {sessions.length === 0 ? (
          <Text tone="tertiary" size="meta" className={`block ${ROW_TEXT_INDENT} py-1`}>
            暂无会话
          </Text>
        ) : (
          sessions.map((session) => renderSessionRow(workspace, session, { draggable: true }))
        )}

        {renderPaginationControls(workspace.id, workspace.sessions.length, COLLAPSED_SESSION_LIMIT)}
      </div>
    );
  };

  const renderWorkspace = (workspace: WorkspaceItem, depth: number): React.ReactNode => {
    const isExpanded = expanded[workspace.id] ?? false;
    const nested = tree.children.get(workspace.id) ?? [];
    return (
      <div key={workspace.id} className="space-y-0.5">
        <WorkspaceRow
          workspace={workspace}
          depth={depth}
          expanded={isExpanded}
          onToggle={() => onToggleWorkspace(workspace.id)}
          onCreateSession={() => onCreateSession(workspace.id)}
          onRemove={() => onRemoveWorkspace(workspace.id)}
        />
        {isExpanded && (
          <>
            {renderSessions(workspace)}
            {nested.map((child) => renderWorkspace(child, depth + 1))}
          </>
        )}
      </div>
    );
  };

  if (loading) {
    return <TreeSkeleton />;
  }

  if (workspaces.length === 0) {
    return (
      <EmptyState
        icon={<FolderIcon size={20} />}
        title="未检测到可用工作区"
        description="用上方的「添加工作区」登记一个目录，这里会列出它的会话。"
      />
    );
  }

  // 按状态：活跃 / 待回复 / 已结束三组可折叠展示。
  if (groupBy === 'status') {
    const totalCount = statusGroups.reduce((sum, group) => sum + group.entries.length, 0);
    if (totalCount === 0) {
      return (
        <EmptyState
          icon={<IconNewChat size={20} />}
          title="还没有会话"
          description="在工作区下新建会话，这里会按会话状态分组展示。"
        />
      );
    }
    return (
      <div className="space-y-0.5">
        {statusGroups.map((group) => {
          const isExpanded = statusExpanded[group.id] ?? group.entries.length > 0;
          const pageKey = `status:${group.id}`;
          const limit = visibleLimits[pageKey] ?? COLLAPSED_SESSION_LIMIT;
          const shown = group.entries.slice(0, limit);

          return (
            <div key={group.id} className="space-y-0.5">
              <StatusGroupRow
                id={group.id}
                label={group.label}
                count={group.entries.length}
                expanded={isExpanded}
                onToggle={() =>
                  setStatusExpanded((previous) => ({
                    ...previous,
                    [group.id]: !isExpanded,
                  }))
                }
              />
              {isExpanded && (
                <div className="space-y-0.5 pb-1">
                  {shown.length === 0 ? (
                    <Text tone="tertiary" size="meta" className={`block ${ROW_TEXT_INDENT} py-1`}>
                      {group.emptyLabel}
                    </Text>
                  ) : (
                    shown.map(({ workspace, session }) =>
                      renderSessionRow(workspace, session, { showWorkspace: true }),
                    )
                  )}
                  {renderPaginationControls(pageKey, group.entries.length, COLLAPSED_SESSION_LIMIT)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // 单列表：不出现工作区分组，全部会话平铺成一张列表（分批挂载防超长列表卡顿）。
  if (groupBy === 'flat') {
    if (flatEntries.length === 0) {
      return (
        <EmptyState
          icon={<IconNewChat size={20} />}
          title="还没有会话"
          description="在工作区下新建会话，这里会按最近更新列出它们。"
        />
      );
    }
    const flatLimit = visibleLimits['flat'] ?? FLAT_INITIAL_LIMIT;
    const shownFlat = flatEntries.slice(0, flatLimit);
    return (
      <div className="space-y-0.5">
        {shownFlat.map(({ workspace, session }) =>
          renderSessionRow(workspace, session, { showWorkspace: true }),
        )}
        {renderPaginationControls('flat', flatEntries.length, FLAT_INITIAL_LIMIT)}
      </div>
    );
  }

  return <div className="space-y-0.5">{tree.roots.map((item) => renderWorkspace(item, 0))}</div>;
};

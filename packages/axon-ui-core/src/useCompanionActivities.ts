import { useCallback, useEffect, useRef, useState } from 'react';
import * as ipc from './ipc';
import type { SessionItem, WorkspaceItem } from './types';

/*
 * 双端共享的伴侣「运行中会话」聚合 Hook。
 *
 * 仅展示正在运行的会话（不含后台作业、子代理、目标与定时任务）：
 * - 移动端传入 workspaces 直接派生，零额外 HTTP 请求；
 * - 桌面悬浮球在「运行中」页签打开时拉取工作区列表，仅在有运行中会话时按 5s 刷新。
 */

export interface CompanionActivitySession {
  workspace: WorkspaceItem;
  session: SessionItem;
}

export interface CompanionActivitiesSnapshot {
  loading: boolean;
  runningSessions: CompanionActivitySession[];
  refresh: () => void;
}

export function useCompanionActivities(params: {
  active: boolean;
  workspaces?: readonly WorkspaceItem[];
}): CompanionActivitiesSnapshot {
  const { active, workspaces: providedWorkspaces } = params;
  const [loading, setLoading] = useState(false);
  const [fetchedWorkspaces, setFetchedWorkspaces] = useState<WorkspaceItem[]>([]);
  const [tick, setTick] = useState(0);

  const workspacesRef = useRef(providedWorkspaces);
  workspacesRef.current = providedWorkspaces;

  const refresh = useCallback(() => setTick((v) => v + 1), []);

  useEffect(() => {
    if (!active || workspacesRef.current !== undefined) return undefined;
    let cancelled = false;
    let inflight = false;
    let timer: number | null = null;
    setLoading(true);

    const scheduleNext = (hasRunning: boolean): void => {
      if (cancelled || !hasRunning) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (typeof document !== 'undefined' && document.hidden) {
          scheduleNext(true);
          return;
        }
        void load();
      }, 5_000);
    };

    const load = async (): Promise<void> => {
      if (inflight) return;
      inflight = true;
      try {
        const wsList = await ipc.fetchWorkspaces().catch(() => [] as WorkspaceItem[]);
        if (cancelled) return;
        setFetchedWorkspaces(wsList);
        setLoading(false);
        const hasRunning = wsList.some((ws) =>
          ws.sessions.some((s) => !s.archived && s.running),
        );
        scheduleNext(hasRunning);
      } finally {
        inflight = false;
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [active, tick]);

  const sourceWorkspaces = providedWorkspaces ?? fetchedWorkspaces;
  const runningSessions: CompanionActivitySession[] = [];

  for (const workspace of sourceWorkspaces) {
    for (const session of workspace.sessions) {
      if (session.archived || !session.running) continue;
      runningSessions.push({ workspace, session });
    }
  }

  return {
    loading: providedWorkspaces !== undefined ? false : loading,
    runningSessions,
    refresh,
  };
}

import { useEffect, useRef, useState } from 'react';
import { isDesktopHost } from '@yino/ui-core/backend';
import * as ipc from '@yino/ui-core/ipc';
import type { SessionSelection } from '@yino/ui-core/conversation/useConversation';
import type { NavTab, SettingsSection, WorkspaceItem } from '@yino/ui-core/types';
import { OPEN_COMMAND_PALETTE_EVENT } from './desktopGuards';

interface UseDesktopNativeShellParams {
  workspaces: readonly WorkspaceItem[];
  running: boolean;
  unreadCount: number;
  pendingQuestionCount: number;
  onSelectTab: (tab: NavTab) => void;
  onOpenSettingsAt: (section: SettingsSection) => void;
  onToggleSidebar: () => void;
  onSelectSession: (selection: SessionSelection) => void;
  onWorkspacesChange: (list: WorkspaceItem[]) => void;
}

const VALID_SECTIONS = new Set<SettingsSection>([
  'connection',
  'general',
  'voice',
  'location',
  'models',
  'pricing',
  'balancer',
  'remote',
  'memory',
  'mcp',
  'skills',
  'agents',
  'usage',
  'companion',
  'system',
  'about',
]);

function findSession(list: readonly WorkspaceItem[], sessionId: string): SessionSelection | null {
  for (const ws of list) {
    const match = ws.sessions.find((s) => s.id === sessionId);
    if (match !== undefined) {
      return {
        workspaceId: ws.id,
        workspacePath: ws.path,
        sessionId: match.id,
        destination: match.destination,
        title: match.title,
        channel: match.channel,
        pending: match.pending,
        draft: match.draft,
      };
    }
  }
  return null;
}

/**
 * 桌面原生外壳事件协调器：
 * - 任务栏 / Dock 状态带 120ms 防抖与去重签名（`attention` 立即触发）；
 * - 回调通过 ref 稳定化，Tauri 监听仅挂载一次，多会话高频刷新零重复解绑/重绑；
 * - 支持冷启动 `yino://session/<id>` 深链在工作区清单到达后自动跳转。
 */
export function useDesktopNativeShell(params: UseDesktopNativeShellParams): void {
  const { workspaces, running, unreadCount, pendingQuestionCount } = params;
  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const callbacksRef = useRef(params);
  callbacksRef.current = params;

  const [pendingDeepLinkSession, setPendingDeepLinkSession] = useState<string | null>(null);
  const prevQuestionsRef = useRef(0);
  const lastTaskbarSigRef = useRef('');
  const taskbarTimerRef = useRef<number | null>(null);

  // 工作区清单加载完成后消费冷启动暂存的 session 深链。
  useEffect(() => {
    if (pendingDeepLinkSession === null || workspaces.length === 0) return;
    const matched = findSession(workspaces, pendingDeepLinkSession);
    if (matched !== null) {
      callbacksRef.current.onSelectSession(matched);
      callbacksRef.current.onSelectTab('chat');
      setPendingDeepLinkSession(null);
    }
  }, [pendingDeepLinkSession, workspaces]);

  // 同步任务栏 / Dock 状态（防抖合并多会话并发波动，attention 立即触发）。
  useEffect(() => {
    if (!isDesktopHost()) return undefined;
    const attention = pendingQuestionCount > prevQuestionsRef.current;
    prevQuestionsRef.current = pendingQuestionCount;
    const badgeCount = Math.max(0, unreadCount + pendingQuestionCount);
    const sig = `${running ? 1 : 0}:${badgeCount}`;
    if (!attention && lastTaskbarSigRef.current === sig) return undefined;

    const flush = () => {
      lastTaskbarSigRef.current = sig;
      void ipc
        .desktopSetTaskbarState({
          running,
          progressPercent: null,
          badgeCount,
          attention,
        })
        .catch(() => undefined);
    };

    if (taskbarTimerRef.current !== null) {
      window.clearTimeout(taskbarTimerRef.current);
      taskbarTimerRef.current = null;
    }
    if (attention) {
      flush();
      return undefined;
    }
    taskbarTimerRef.current = window.setTimeout(flush, 120);
    return () => {
      if (taskbarTimerRef.current !== null) {
        window.clearTimeout(taskbarTimerRef.current);
        taskbarTimerRef.current = null;
      }
    };
  }, [running, unreadCount, pendingQuestionCount]);

  // 仅挂载一次原生事件监听（零重绑、零重复拉取冷启动深链）。
  useEffect(() => {
    if (!isDesktopHost()) return undefined;
    let cancelled = false;
    const disposers: Array<() => void> = [];

    const handleDeepLink = (payload: ipc.DeepLinkAction | null) => {
      if (payload === null) return;
      if (payload.action === 'open_settings' && payload.settingsSection) {
        const section = payload.settingsSection as SettingsSection;
        if (VALID_SECTIONS.has(section)) callbacksRef.current.onOpenSettingsAt(section);
      } else if (payload.action === 'new_chat') {
        callbacksRef.current.onSelectTab('chat');
      } else if (payload.action === 'open_session' && payload.sessionId) {
        const matched = findSession(workspacesRef.current, payload.sessionId);
        if (matched !== null) {
          callbacksRef.current.onSelectSession(matched);
          callbacksRef.current.onSelectTab('chat');
        } else {
          setPendingDeepLinkSession(payload.sessionId);
        }
      }
    };

    void ipc
      .desktopTakePendingDeepLink()
      .then((pending) => {
        if (!cancelled) handleDeepLink(pending);
      })
      .catch(() => undefined);

    void import('@tauri-apps/api/event')
      .then(async ({ listen }) => {
        const stopMenu = await listen<string>('yino://app-menu-action', (event) => {
          const cb = callbacksRef.current;
          switch (event.payload) {
            case 'about':
              cb.onOpenSettingsAt('about');
              break;
            case 'settings':
              cb.onOpenSettingsAt('general');
              break;
            case 'new_chat':
            case 'nav_chat':
              cb.onSelectTab('chat');
              break;
            case 'nav_automation':
              cb.onSelectTab('automation');
              break;
            case 'nav_goals':
              cb.onSelectTab('goals');
              break;
            case 'nav_memory':
              cb.onSelectTab('memory');
              break;
            case 'toggle_sidebar':
              cb.onToggleSidebar();
              break;
            case 'command_palette':
              window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT));
              break;
            case 'add_workspace':
              void ipc
                .pickDirectory()
                .then((dir) => (dir !== null ? ipc.addWorkspace(dir) : null))
                .then((list) => {
                  if (list !== null) cb.onWorkspacesChange(list);
                })
                .catch(() => undefined);
              break;
            default:
              break;
          }
        });
        if (cancelled) stopMenu();
        else disposers.push(stopMenu);

        const stopDeepLink = await listen<ipc.DeepLinkAction>('yino://deep-link', (event) => {
          handleDeepLink(event.payload);
        });
        if (cancelled) stopDeepLink();
        else disposers.push(stopDeepLink);
      })
      .catch(() => undefined);

    const handleDirectoriesDropped = (event: Event) => {
      const dirs = (event as CustomEvent<string[]>).detail;
      if (!Array.isArray(dirs) || dirs.length === 0) return;
      const first = dirs[0];
      const name = first.split(/[\\/]/).filter(Boolean).pop() ?? first;
      void ipc
        .confirmDestructiveAction({
          title: '添加工作区',
          message: `是否将「${name}」添加为工作区？`,
          subject: first,
          confirmLabel: '添加',
          cancelLabel: '取消',
          tone: 'info',
        })
        .then(async (confirmed) => {
          if (confirmed !== true) return;
          const updated = await ipc.addWorkspace(first);
          callbacksRef.current.onWorkspacesChange(updated);
        })
        .catch(() => undefined);
    };

    window.addEventListener('yino:native-directories-dropped', handleDirectoriesDropped);
    return () => {
      cancelled = true;
      window.removeEventListener('yino:native-directories-dropped', handleDirectoriesDropped);
      for (const dispose of disposers) dispose();
    };
  }, []);
}

import { useEffect, useMemo, useRef, useState } from 'react';
import * as ipc from '@yino/ui-core/ipc';
import type { IslandRuntimeSyncState } from '@yino/ui-core/ipcPreferences';
import type { SessionSelection } from '@yino/ui-core/conversation/useConversation';
import { isRunning, type SessionRuntimeFacts } from '@yino/ui-core/conversation/runtimeFacts';
import {
  currentTurnProgress,
  subscribeTurnProgress,
  type TurnProgressSnapshot,
} from '@yino/ui-core/conversation/turnProgress';
import { useSessionPresentationMode } from '@yino/ui-core/presentationMode';
import { applyTheme } from '@yino/ui-core/theme';
import { installIslandCueUnlock, playIslandCue } from '@yino/ui-core/speech/islandCueAudio';
import { invalidateVoiceRuntimeCache } from '@yino/ui-core/speech/voicePermission';
import type { GatewayHealth, SettingsSection, WorkspaceItem } from '@yino/ui-core/types';

/** 灵动岛提交消息或回答提问后，向主窗口内当前会话视图广播的轻量窗口事件。 */
export const ISLAND_SESSION_CHANGED_WINDOW_EVENT = 'yino:island-session-changed';

/** 订阅灵动岛会话变更通知：命中当前会话时立即触发提问对账，杜绝旧问答卡残留。 */
export function useIslandQuestionReconcile(
  sessionId: string | null,
  reconcile: () => void,
): void {
  const reconcileRef = useRef(reconcile);
  reconcileRef.current = reconcile;
  useEffect(() => {
    if (sessionId === null) return undefined;
    const handler = (event: Event): void => {
      const targetId = (event as CustomEvent<{ sessionId?: string | null }>).detail?.sessionId;
      if (targetId == null || targetId === sessionId) {
        reconcileRef.current();
      }
    };
    window.addEventListener(ISLAND_SESSION_CHANGED_WINDOW_EVENT, handler);
    return () => window.removeEventListener(ISLAND_SESSION_CHANGED_WINDOW_EVENT, handler);
  }, [sessionId]);
}

/*
 * 主窗口与独立系统级桌面灵动岛之间的状态同步与导航桥。
 *
 * 从 App.tsx 按职责拆出：
 * - 事件监听仅在挂载期注册一次（通过 ref 读取最新工作区清单），杜绝 15 秒轮询触发监听重绑；
 * - 按灵动岛开关与快照去重按需同步运行态摘要，灵动岛关闭时零额外 HTTP/IPC 开销；
 * - 灵动岛打开新会话若尚未落入本地工作区缓存，自动拉取一次最新清单再定位，确保首点直达；
 * - 监听灵动岛静默变更通知，主窗口不弹起即可刷新侧栏会话与待答状态。
 */

interface CompanionIslandBridgeParams {
  workspaces: readonly WorkspaceItem[];
  activeWorkspace: WorkspaceItem | null;
  selection: SessionSelection | null;
  sessionTitle: string | null;
  sessionRuntime: SessionRuntimeFacts | null;
  health: GatewayHealth | null;
  configRevision: number;
  onSelectSession: (selection: SessionSelection) => void;
  onOpenSettingsAt: (section: SettingsSection) => void;
  onWorkspacesChange?: (list: WorkspaceItem[]) => void;
  onRefreshWorkspaces?: () => Promise<string | null>;
}

const VALID_SETTINGS_SECTIONS = new Set<SettingsSection>([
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

function asSettingsSection(raw: string | null | undefined): SettingsSection | null {
  if (raw === null || raw === undefined) return null;
  return VALID_SETTINGS_SECTIONS.has(raw as SettingsSection) ? (raw as SettingsSection) : null;
}

function findSessionSelection(
  list: readonly WorkspaceItem[],
  sessionId: string,
): SessionSelection | null {
  for (const workspace of list) {
    const match = workspace.sessions.find((session) => session.id === sessionId);
    if (match !== undefined) {
      return {
        workspaceId: workspace.id,
        workspacePath: workspace.path,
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

export interface HeroPendingQuestionTarget {
  count: number;
  open: () => void;
}

function samePendingQuestion(
  a: IslandRuntimeSyncState['pendingQuestion'],
  b: IslandRuntimeSyncState['pendingQuestion'],
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.sessionId === b.sessionId &&
    a.callId === b.callId &&
    a.questionId === b.questionId &&
    a.header === b.header &&
    a.question === b.question &&
    a.status === b.status &&
    a.deadlineAtMs === b.deadlineAtMs &&
    a.options.length === b.options.length
  );
}

/** 逐字段原始比较（替代 JSON.stringify，零字符串分配）。 */
function sameIslandSyncState(
  a: IslandRuntimeSyncState | null,
  b: IslandRuntimeSyncState,
): boolean {
  if (a === null) return false;
  return (
    a.workspaceId === b.workspaceId &&
    a.workspaceName === b.workspaceName &&
    a.sessionId === b.sessionId &&
    a.sessionTitle === b.sessionTitle &&
    a.destination === b.destination &&
    a.working === b.working &&
    (a.runningSessionCount ?? 0) === (b.runningSessionCount ?? 0) &&
    (a.workingStageKind ?? null) === (b.workingStageKind ?? null) &&
    (a.workingBackgroundTitle ?? null) === (b.workingBackgroundTitle ?? null) &&
    a.workingText === b.workingText &&
    (a.workingDetail ?? null) === (b.workingDetail ?? null) &&
    (a.workingPrimary ?? null) === (b.workingPrimary ?? null) &&
    (a.workingStartedAtMs ?? null) === (b.workingStartedAtMs ?? null) &&
    (a.canInterrupt ?? false) === (b.canInterrupt ?? false) &&
    (a.lastReplyPreview ?? null) === (b.lastReplyPreview ?? null) &&
    (a.activeModel ?? null) === (b.activeModel ?? null) &&
    (a.activeReasoningEffort ?? null) === (b.activeReasoningEffort ?? null) &&
    (a.mainFocused ?? false) === (b.mainFocused ?? false) &&
    a.gatewayAvailable === b.gatewayAvailable &&
    samePendingQuestion(a.pendingQuestion, b.pendingQuestion)
  );
}

/** 首屏发起语音对话：尊重用户灵动岛开关，关闭或不支持时回落主窗输入坞声学舞台。 */
export function startHeroVoiceCall(): void {
  void ipc
    .desktopPreferences()
    .then((prefs) => {
      if (prefs.islandCapability?.supported === false || prefs.island?.enabled === false) {
        window.dispatchEvent(new CustomEvent('yino:start-composer-voice'));
        return;
      }
      return ipc.islandTriggerWakeCall({ source: 'hero' });
    })
    .catch(() => {
      window.dispatchEvent(new CustomEvent('yino:start-composer-voice'));
    });
}

export function useCompanionIslandBridge({
  workspaces,
  activeWorkspace,
  selection,
  sessionTitle,
  sessionRuntime,
  health,
  configRevision,
  onSelectSession,
  onOpenSettingsAt,
  onWorkspacesChange,
  onRefreshWorkspaces,
}: CompanionIslandBridgeParams): { heroPendingQuestion: HeroPendingQuestionTarget | null } {
  const [islandActive, setIslandActive] = useState(true);
  const [mainFocused, setMainFocused] = useState<boolean>(
    () => typeof document !== 'undefined' && !document.hidden && document.hasFocus(),
  );
  const mainFocusedRef = useRef(mainFocused);
  mainFocusedRef.current = mainFocused;
  const [sessionSyncTick, setSessionSyncTick] = useState(0);
  const lastPushedSnapshotRef = useRef<IslandRuntimeSyncState | null>(null);
  const latestBaseSnapshotRef = useRef<IslandRuntimeSyncState | null>(null);
  const turnProgressRef = useRef<TurnProgressSnapshot>(currentTurnProgress());
  const progressTimerRef = useRef<number | null>(null);
  const questionCacheRef = useRef<{
    key: string;
    value: IslandRuntimeSyncState['pendingQuestion'];
  } | null>(null);

  const workspacesRef = useRef(workspaces);
  workspacesRef.current = workspaces;
  const onSelectSessionRef = useRef(onSelectSession);
  onSelectSessionRef.current = onSelectSession;
  const onOpenSettingsAtRef = useRef(onOpenSettingsAt);
  onOpenSettingsAtRef.current = onOpenSettingsAt;
  const onWorkspacesChangeRef = useRef(onWorkspacesChange);
  onWorkspacesChangeRef.current = onWorkspacesChange;
  const onRefreshWorkspacesRef = useRef(onRefreshWorkspaces);
  onRefreshWorkspacesRef.current = onRefreshWorkspaces;

  /* 监听灵动岛启停与平台支持：关闭或不支持时跳过对账 HTTP 与同步 IPC。 */
  useEffect(() => {
    let cancelled = false;
    void ipc
      .desktopPreferences()
      .then((prefs) => {
        if (cancelled) return;
        const supported = prefs.islandCapability?.supported !== false;
        const enabled = prefs.island?.enabled !== false;
        setIslandActive(supported && enabled);
      })
      .catch(() => undefined);

    let unlisten: (() => void) | null = null;
    void ipc
      .listenIslandPreferencesChanged((next) => {
        if (!cancelled) {
          setIslandActive(next.enabled);
          if (next.enabled) lastPushedSnapshotRef.current = null;
        }
      })
      .then((dispose) => {
        if (cancelled) dispose();
        else unlisten = dispose;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  /* 追踪主窗口前后台焦点态：主窗唤醒到前台时通知灵动岛自动极限吸边隐身，避免遮挡顶部指标条。 */
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const syncFocus = (): void => {
      setMainFocused(!document.hidden && document.hasFocus());
    };
    const handleBlur = (): void => setMainFocused(false);
    const handleFocus = (): void => setMainFocused(!document.hidden);
    syncFocus();
    window.addEventListener('focus', handleFocus);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', syncFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', syncFocus);
    };
  }, []);

  /* 配置变更（如刚保存语音提供方）时立即失效语音就绪短缓存，不再触发无谓的人格大图重载风暴。 */
  useEffect(() => {
    if (configRevision === 0) return;
    invalidateVoiceRuntimeCache();
  }, [configRevision]);

  /* 跨工作区扫描首个后台运行中会话与首个待答提问会话（主窗在首屏无会话时灵动岛仍可闭环感知）。 */
  const workspaceSignals = useMemo(() => {
    let runningSession: {
      workspaceId: string;
      workspaceName: string;
      sessionId: string;
      title: string;
      destination: string;
    } | null = null;
    let pendingSessionId: string | null = null;
    let pendingSessionCount = 0;
    let runningSessionCount = 0;

    for (const workspace of workspaces) {
      for (const session of workspace.sessions) {
        if (session.archived || session.draft) continue;
        if (session.running) {
          runningSessionCount += 1;
          if (runningSession === null) {
            runningSession = {
              workspaceId: workspace.id,
              workspaceName: workspace.name,
              sessionId: session.id,
              title: session.title,
              destination: session.destination,
            };
          }
        }
        const pendingCount = session.pending_question_count ?? 0;
        if (pendingSessionId === null && pendingCount > 0) {
          pendingSessionId = session.id;
          pendingSessionCount = pendingCount;
        }
      }
    }
    return { runningSession, runningSessionCount, pendingSessionId, pendingSessionCount };
  }, [workspaces]);

  // 仅提取参与灵动岛投影的原始标量，避免无关运行时字段变动反复触发同步与 HTTP 提问对账。
  const rtTurnRunning = sessionRuntime?.turnRunning === true;
  const rtActiveSubagents = sessionRuntime?.activeSubagents ?? 0;
  const rtActiveJobs = sessionRuntime?.activeJobs ?? 0;
  const rtHasPendingQuestion = sessionRuntime?.hasPendingQuestion === true;
  const selectedWorking = isRunning(sessionRuntime);

  const bridgeSessionKey =
    selection === null ? null : `${selection.workspaceId}:${selection.sessionId}`;
  const { mode: presentationMode } = useSessionPresentationMode(bridgeSessionKey);
  const selectedSessionId = selection?.draft === true ? null : (selection?.sessionId ?? null);
  const bgRun = selectedSessionId === null ? workspaceSignals.runningSession : null;
  const backgroundSession = !selectedWorking ? workspaceSignals.runningSession : null;
  const effectiveWorking = selectedWorking || bgRun !== null;
  const totalRunningCount = Math.max(workspaceSignals.runningSessionCount, selectedWorking ? 1 : 0);
  const everyday = presentationMode === 'everyday';
  const effectiveWorkingText = selectedWorking
    ? rtTurnRunning
      ? '正在准备'
      : rtActiveSubagents > 0
        ? everyday
          ? `并行协作中（${rtActiveSubagents}）`
          : `子代理执行中（${rtActiveSubagents}）`
        : everyday
          ? `后台处理中（${rtActiveJobs}）`
          : `后台作业执行中（${rtActiveJobs}）`
    : bgRun !== null
      ? totalRunningCount > 1
        ? `${totalRunningCount} 个会话运行中`
        : '后台运行中'
      : null;

  // 当前会话优先对账待答提问；当前会话无提问或主窗在首屏时，自动兜底到跨会话首个待确认提问。
  const questionTargetSessionId =
    selectedSessionId !== null && rtHasPendingQuestion
      ? selectedSessionId
      : workspaceSignals.pendingSessionId;
  const questionCacheKey =
    questionTargetSessionId !== null
      ? `${questionTargetSessionId}:${rtHasPendingQuestion ? 1 : 0}:${workspaceSignals.pendingSessionCount}:${sessionSyncTick}`
      : '';

  /* 推送运行态摘要给独立灵动岛浮窗（仅在启用且内容变化时发送）。 */
  useEffect(() => {
    if (!islandActive) return;
    let cancelled = false;

    const pushState = async (): Promise<void> => {
      let pendingQuestion: IslandRuntimeSyncState['pendingQuestion'] = null;
      if (questionTargetSessionId !== null) {
        if (questionCacheRef.current?.key === questionCacheKey) {
          pendingQuestion = questionCacheRef.current.value;
        } else {
          try {
            const questions = await ipc.conversationSessionQuestions(questionTargetSessionId);
            const active = questions.find(
              (item) =>
                item.status === 'pending' ||
                item.status === 'extended' ||
                item.status === 'suspended',
            );
            const first = active?.questions?.[0];
            if (active !== undefined && first !== undefined) {
              pendingQuestion = {
                sessionId: questionTargetSessionId,
                callId: active.callId,
                questionId: first.id,
                header: (first.header ?? '').trim(),
                question: first.question,
                options: (first.options ?? []).map((opt) => ({
                  label: opt.label,
                  description: opt.description ?? undefined,
                })),
                questionCount: active.questions.length,
                multiple: first.multiSelect === true,
                status: active.status,
                deadlineAtMs: active.deadlineAtMs ?? null,
              };
            }
            questionCacheRef.current = { key: questionCacheKey, value: pendingQuestion };
          } catch {
            // 提问对账失败时不阻塞其余运行态同步。
          }
        }
      } else {
        questionCacheRef.current = null;
      }
      if (cancelled) return;
      const baseSnapshot: IslandRuntimeSyncState = {
        workspaceId: selection?.workspaceId ?? bgRun?.workspaceId ?? activeWorkspace?.id ?? null,
        workspaceName: bgRun?.workspaceName ?? activeWorkspace?.name ?? null,
        sessionId: selectedSessionId ?? bgRun?.sessionId ?? null,
        sessionTitle: sessionTitle ?? selection?.title ?? bgRun?.title ?? null,
        destination:
          (selection?.draft === true ? null : (selection?.destination ?? null)) ??
          bgRun?.destination ??
          null,
        working: effectiveWorking,
        runningSessionCount: totalRunningCount,
        workingStageKind: !selectedWorking && bgRun !== null ? 'preparing' : null,
        workingBackgroundTitle: backgroundSession?.title ?? null,
        workingText: effectiveWorkingText,
        workingDetail: !selectedWorking && bgRun !== null ? (bgRun.title || null) : null,
        workingPrimary: null,
        workingStartedAtMs: null,
        canInterrupt: false,
        lastReplyPreview: null,
        activeModel: null,
        activeReasoningEffort: null,
        mainFocused,
        pendingQuestion,
        gatewayAvailable: health?.available !== false,
      };
      latestBaseSnapshotRef.current = baseSnapshot;
      const live = turnProgressRef.current;
      const matchedLive = live.sessionId !== null && live.sessionId === baseSnapshot.sessionId;
      const snapshot: IslandRuntimeSyncState = matchedLive
        ? {
            ...baseSnapshot,
            workingStageKind: live.working ? (live.stageKind ?? 'preparing') : null,
            workingText: live.working && live.stage ? live.stage : baseSnapshot.workingText,
            // 仅同步低频静态细节（工具名/意图或重试次数），绝不同步高频流式正文节选。
            workingDetail: live.working ? (live.toolLabel ?? live.stageDetail ?? null) : null,
            workingPrimary: live.working ? (live.stage ?? baseSnapshot.workingText) : null,
            workingStartedAtMs: live.working ? live.startedAtMs : null,
            canInterrupt: live.working ? live.canInterrupt : false,
            lastReplyPreview: !baseSnapshot.working ? live.lastReplyPreview : null,
            activeModel: live.model ?? null,
            activeReasoningEffort: live.reasoningEffort ?? null,
          }
        : baseSnapshot;
      if (sameIslandSyncState(lastPushedSnapshotRef.current, snapshot)) return;
      lastPushedSnapshotRef.current = snapshot;
      await ipc.islandSyncState(snapshot).catch(() => undefined);
    };

    void pushState();
    return () => {
      cancelled = true;
    };
  }, [
    activeWorkspace?.id,
    activeWorkspace?.name,
    bgRun?.destination,
    bgRun?.sessionId,
    bgRun?.title,
    bgRun?.workspaceId,
    bgRun?.workspaceName,
    backgroundSession?.title,
    effectiveWorking,
    effectiveWorkingText,
    totalRunningCount,
    health?.available,
    islandActive,
    mainFocused,
    questionCacheKey,
    questionTargetSessionId,
    selectedSessionId,
    selection?.destination,
    selection?.draft,
    selection?.title,
    selection?.workspaceId,
    sessionTitle,
  ]);

  /* 订阅会话实时进度轻总线：仅在离散状态机迁移时同步，120ms 尾合批防工具突发抖动，零流式正文 IPC。 */
  useEffect(() => {
    if (!islandActive) return;
    let lastStageKey = '';
    let lastWorking = false;
    let lastFlushAt = 0;
    const flush = (): void => {
      if (progressTimerRef.current !== null) {
        window.clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
      }
      const base = latestBaseSnapshotRef.current;
      if (base === null) return;
      const live = turnProgressRef.current;
      const matched = live.sessionId !== null && live.sessionId === base.sessionId;
      const merged: IslandRuntimeSyncState = matched
        ? {
            ...base,
            runningSessionCount: live.working
              ? Math.max(base.runningSessionCount ?? 0, 1)
              : base.runningSessionCount,
            workingStageKind: live.working ? (live.stageKind ?? 'preparing') : null,
            workingText: live.working && live.stage ? live.stage : base.workingText,
            workingDetail: live.working ? (live.toolLabel ?? live.stageDetail ?? null) : null,
            workingPrimary: live.working ? (live.stage ?? base.workingText) : null,
            workingStartedAtMs: live.working ? live.startedAtMs : null,
            canInterrupt: live.working ? live.canInterrupt : false,
            lastReplyPreview: !base.working ? live.lastReplyPreview : null,
            activeModel: live.model ?? null,
            activeReasoningEffort: live.reasoningEffort ?? null,
          }
        : base;
      lastFlushAt = Date.now();
      if (sameIslandSyncState(lastPushedSnapshotRef.current, merged)) return;
      lastPushedSnapshotRef.current = merged;
      void ipc.islandSyncState(merged).catch(() => undefined);
    };

    const unsubscribe = subscribeTurnProgress((next) => {
      turnProgressRef.current = next;
      const staticDetail = next.working ? (next.toolLabel ?? next.stageDetail ?? '') : '';
      const preview = next.working ? '' : (next.lastReplyPreview ?? '');
      const stageKey = `${next.sessionId ?? ''}:${next.working ? 1 : 0}:${next.stageKind ?? ''}:${next.stage ?? ''}:${staticDetail}:${next.canInterrupt ? 1 : 0}:${next.model ?? ''}:${next.reasoningEffort ?? ''}:${preview}`;
      if (stageKey === lastStageKey) return;
      const workingFlipped = lastWorking !== next.working;
      lastStageKey = stageKey;
      lastWorking = next.working;
      if (workingFlipped || Date.now() - lastFlushAt >= 120) {
        flush();
      } else if (progressTimerRef.current === null) {
        progressTimerRef.current = window.setTimeout(flush, 120);
      }
    });

    return () => {
      unsubscribe();
      if (progressTimerRef.current !== null) {
        window.clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
      }
    };
  }, [islandActive]);

  /* 跨窗口事件监听仅在挂载期注册一次：绝不随 workspaces 轮询反复拆装。 */
  useEffect(() => {
    let cancelled = false;
    const disposers: (() => void)[] = [];

    const openSessionById = async (sessionId: string): Promise<void> => {
      const localMatch = findSessionSelection(workspacesRef.current, sessionId);
      if (localMatch !== null) {
        onSelectSessionRef.current(localMatch);
        return;
      }
      try {
        const fresh = await ipc.fetchWorkspaces();
        if (cancelled) return;
        onWorkspacesChangeRef.current?.(fresh);
        const refreshedMatch = findSessionSelection(fresh, sessionId);
        if (refreshedMatch !== null) {
          onSelectSessionRef.current(refreshedMatch);
        }
      } catch {
        // 刷新失败时保持当前视图。
      }
    };

    const register = (promise: Promise<() => void>): void => {
      void promise
        .then((dispose) => {
          if (cancelled) dispose();
          else disposers.push(dispose);
        })
        .catch(() => undefined);
    };

    register(
      ipc.listenIslandMainAction((payload) => {
        if (cancelled) return;
        if (payload.action === 'open_settings') {
          onOpenSettingsAtRef.current(asSettingsSection(payload.settingsSection) ?? 'system');
          return;
        }
        if (payload.action === 'open_session' && payload.sessionId) {
          void openSessionById(payload.sessionId);
        }
      }),
    );

    register(
      ipc.listenIslandSessionChanged((payload) => {
        if (cancelled) return;
        lastPushedSnapshotRef.current = null;
        questionCacheRef.current = null;
        setSessionSyncTick((value) => value + 1);
        void onRefreshWorkspacesRef.current?.().catch(() => undefined);
        window.dispatchEvent(
          new CustomEvent(ISLAND_SESSION_CHANGED_WINDOW_EVENT, {
            detail: { sessionId: payload.sessionId ?? null },
          }),
        );
      }),
    );

    register(
      ipc.listenThemeChanged((theme) => {
        if (!cancelled) applyTheme(theme);
      }),
    );

    // 主窗首次手势预解锁本地音效，并承接灵动岛冷启未解锁时的同一套合成提示音兜底播放。
    disposers.push(installIslandCueUnlock());
    register(
      ipc.listenIslandAudioFallback(({ sound, tone }) => {
        if (!cancelled) {
          void playIslandCue(sound, tone ?? 'ok');
        }
      }),
    );

    const handleCustomSection = (event: Event): void => {
      const detail = (event as CustomEvent<string>).detail;
      const section = asSettingsSection(detail);
      if (section !== null) onOpenSettingsAtRef.current(section);
    };
    window.addEventListener('yino:open-settings-section', handleCustomSection);
    disposers.push(() =>
      window.removeEventListener('yino:open-settings-section', handleCustomSection),
    );

    return () => {
      cancelled = true;
      for (const dispose of disposers) dispose();
    };
  }, []);

  const heroPendingQuestion = useMemo<HeroPendingQuestionTarget | null>(() => {
    let count = 0;
    let firstTarget: SessionSelection | null = null;
    for (const workspace of workspaces) {
      for (const session of workspace.sessions) {
        if (session.archived) continue;
        const pendingCount = session.pending_question_count ?? 0;
        if (pendingCount > 0) {
          count += pendingCount;
          if (firstTarget === null) {
            firstTarget = {
              workspaceId: workspace.id,
              workspacePath: workspace.path,
              sessionId: session.id,
              destination: session.destination,
              title: session.title,
              channel: session.channel,
              pending: session.pending,
              draft: session.draft,
            };
          }
        }
      }
    }
    if (count === 0 || firstTarget === null) return null;
    const target = firstTarget;
    return {
      count,
      open: () => onSelectSessionRef.current(target),
    };
  }, [workspaces]);

  return { heroPendingQuestion };
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as ipc from '@axon/ui-core/ipc';
import type { IslandRuntimeSyncState, IslandWakeCallPayload } from '@axon/ui-core/ipcPreferences';
import { usePersonaProfile } from '@axon/ui-core/personaAssets';
import { quickShortcutPresetLabel } from '@axon/ui-core/platformShortcuts';
import { useComposerVoice } from '@axon/ui-core/components/conversation/useComposerVoice';
import type { WakeListenerStatus } from '@axon/ui-core/speech/wakeWord';
import type { IslandNotificationPayload, IslandPreferences } from '@axon/ui-core/types';
import { OPEN_COMMAND_PALETTE_EVENT, installDesktopGuards } from '../desktopGuards';
import { TextSelectionMenuHost } from '../components/ui/TextSelectionMenuHost';
import { dismissClipboardFingerprint } from './ClipboardSenseChip';
import { DesktopAssistant } from './DesktopAssistant';
import { IslandAlertCard } from './IslandAlertCard';
import { useCompanionBootstrap } from './useCompanionBootstrap';
import { useIslandNotificationAlert } from './useIslandNotificationAlert';
import { useCompanionSurfaceLayout } from './useCompanionSurfaceLayout';
import {
  IslandDrawer,
  type IslandDrawerTab,
  type IslandRecentNotice,
} from './IslandDrawer';
import type { SelectedOrbSession } from './CompanionSessionBar';
import { useIslandDrawerActions } from './useIslandDrawerActions';
import {
  DEFAULT_ISLAND_PREFS,
  EMPTY_ISLAND_SYNC_STATE,
  deriveIslandMood,
  derivePillStatusLine,
  pickWorkspaceSessionTarget,
  resolveActiveIslandTarget,
  resolveTuckSide,
  type ResolvedSessionTarget,
} from './islandModel';

/*
 * 独立系统级悬浮球浮窗应用根（加载自 `index.html?surface=island`）。
 * 仅保留头像悬浮球单形态，支持跨会话切换、模型/推理强度同步、右击下载与全局热键。
 */

type OrbSessionMode =
  | { kind: 'follow-main' }
  | { kind: 'session'; target: SelectedOrbSession }
  | { kind: 'new' };

export const CompanionIslandApp: React.FC = () => {
  const persona = usePersonaProfile();
  const [prefs, setPrefs] = useState<IslandPreferences>(DEFAULT_ISLAND_PREFS);
  const [syncState, setSyncState] = useState<IslandRuntimeSyncState>(EMPTY_ISLAND_SYNC_STATE);
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<IslandDrawerTab>('chat');
  const [sessionMode, setSessionMode] = useState<OrbSessionMode>({ kind: 'follow-main' });
  const [microChatRefreshTick, setMicroChatRefreshTick] = useState(0);
  const [followToken, setFollowToken] = useState(0);
  const [activeWorkspacePath, setActiveWorkspacePath] = useState<string | null>(null);
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [composerDraft, setComposerDraft] = useState('');
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [selectedEffort, setSelectedEffort] = useState<string | null>(null);
  const [persistedModel, setPersistedModel] = useState<string | null>(null);
  const [persistedEffort, setPersistedEffort] = useState<string | null>(null);
  const [drawerWorking, setDrawerWorking] = useState(false);
  const [drawerCanInterrupt, setDrawerCanInterrupt] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const [recentNotice, setRecentNotice] = useState<IslandRecentNotice | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastWakeWord, setLastWakeWord] = useState<string | null>(null);
  const [voiceOwner, setVoiceOwner] = useState<string | null>(null);
  const [wakeStatus, setWakeStatus] = useState<WakeListenerStatus>({
    state: 'off',
    engine: 'none',
    detail: '未开启语音唤醒',
  });
  const [fallbackTarget, setFallbackTarget] = useState<ResolvedSessionTarget | null>(null);

  const drawerRef = useRef<HTMLDivElement | null>(null);
  const alertRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);
  const lastReportedSurfaceRef = useRef<string>('');
  const capturingRef = useRef(false);
  const prevMainWorkingRef = useRef(false);
  const draftsBySessionRef = useRef<Map<string, string>>(new Map());
  const sessionKey =
    sessionMode.kind === 'session' ? sessionMode.target.sessionId : sessionMode.kind;
  const sessionKeyRef = useRef(sessionKey);
  sessionKeyRef.current = sessionKey;
  const composerDraftRef = useRef(composerDraft);
  composerDraftRef.current = composerDraft;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const syncStateRef = useRef(syncState);
  syncStateRef.current = syncState;
  const fallbackTargetRef = useRef(fallbackTarget);
  fallbackTargetRef.current = fallbackTarget;
  const lastWakeSeqRef = useRef(0);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;

  useEffect(() => installDesktopGuards(), []);

  useEffect(() => {
    let cancelled = false;
    void ipc
      .desktopPreferences()
      .then((pref) => {
        if (cancelled) return;
        setPersistedModel(pref.composerModel ?? null);
        setPersistedEffort(pref.composerReasoningEffort ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const revealChatDrawer = useCallback(() => {
    setTab('chat');
    setExpanded(true);
  }, []);

  const activeTarget: ResolvedSessionTarget | null =
    sessionMode.kind === 'session'
      ? {
          workspaceId: sessionMode.target.workspaceId,
          sessionId: sessionMode.target.sessionId,
          destination: sessionMode.target.destination,
        }
      : sessionMode.kind === 'new'
        ? null
        : resolveActiveIslandTarget(syncState, fallbackTarget);

  const sessionLabel =
    sessionMode.kind === 'new'
      ? '新建对话'
      : sessionMode.kind === 'session'
        ? sessionMode.target.title || sessionMode.target.workspaceName || '已选会话'
        : syncState.sessionTitle || '跟随主窗会话';

  // 切换查看的会话时清除本地模型/强度覆盖，避免串台。
  useEffect(() => {
    setSelectedModel(null);
    setSelectedEffort(null);
  }, [activeTarget?.sessionId]);

  // 主窗模型/推理强度变化时，仅在跟随主窗模式下同步清除本地覆盖。
  useEffect(() => {
    if (sessionMode.kind !== 'follow-main') return;
    setSelectedModel(null);
    setSelectedEffort(null);
  }, [sessionMode.kind, syncState.activeModel, syncState.activeReasoningEffort]);

  // 主窗开始新一轮时，若悬浮球正跟随主窗且停留在对话页，及时触发微对话刷新订阅。
  useEffect(() => {
    const wasWorking = prevMainWorkingRef.current;
    prevMainWorkingRef.current = syncState.working;
    if (!wasWorking && syncState.working && expanded && tab === 'chat' && sessionMode.kind === 'follow-main') {
      setMicroChatRefreshTick((v) => v + 1);
    }
  }, [expanded, sessionMode.kind, syncState.working, tab]);

  const handleOpenMain = useCallback(() => {
    const target = activeTarget ?? resolveActiveIslandTarget(syncStateRef.current, fallbackTargetRef.current);
    setExpanded(false);
    void ipc.islandOpenMain({
      action: target !== null ? 'open_session' : 'show',
      sessionId: target?.sessionId ?? null,
    });
  }, [activeTarget]);

  const ensureTargetSession = useCallback(async (initialTitle?: string): Promise<{
    workspaceId: string;
    sessionId: string;
    replyDestination: string;
  }> => {
    if (sessionMode.kind === 'session') {
      return {
        workspaceId: sessionMode.target.workspaceId,
        sessionId: sessionMode.target.sessionId,
        replyDestination: sessionMode.target.destination,
      };
    }
    if (sessionMode.kind === 'new') {
      const workspaces = await ipc.fetchWorkspaces();
      const { workspace } = pickWorkspaceSessionTarget(workspaces, syncStateRef.current.workspaceId);
      if (workspace === null) throw new Error('尚未添加工作区，请先在主窗口添加');
      const created = await ipc.createSession(workspace.id);
      const selected: SelectedOrbSession = {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        workspacePath: workspace.path ?? null,
        sessionId: created.sessionId,
        title: initialTitle && initialTitle.length > 0 ? initialTitle : '新对话',
        destination: 'desktop',
      };
      setSessionMode({ kind: 'session', target: selected });
      void ipc.islandNotifySessionChanged(created.sessionId).catch(() => undefined);
      return {
        workspaceId: selected.workspaceId,
        sessionId: selected.sessionId,
        replyDestination: selected.destination,
      };
    }

    const active = resolveActiveIslandTarget(syncStateRef.current, fallbackTargetRef.current);
    if (active !== null) {
      return {
        workspaceId: active.workspaceId,
        sessionId: active.sessionId,
        replyDestination: active.destination,
      };
    }
    const workspaces = await ipc.fetchWorkspaces();
    const { workspace, existing } = pickWorkspaceSessionTarget(
      workspaces,
      syncStateRef.current.workspaceId,
    );
    if (workspace === null) throw new Error('尚未添加工作区，请先在主窗口添加');
    if (existing !== null) {
      setFallbackTarget(existing);
      return {
        workspaceId: existing.workspaceId,
        sessionId: existing.sessionId,
        replyDestination: existing.destination,
      };
    }
    const created = await ipc.createSession(workspace.id);
    const next: ResolvedSessionTarget = {
      workspaceId: workspace.id,
      sessionId: created.sessionId,
      destination: 'desktop',
    };
    setFallbackTarget(next);
    return {
      workspaceId: next.workspaceId,
      sessionId: next.sessionId,
      replyDestination: next.destination,
    };
  }, [sessionMode]);

  const actions = useIslandDrawerActions({
    pendingQuestion: syncState.pendingQuestion,
    ensureTargetSession,
    onRevealChatDrawer: revealChatDrawer,
    onClearRecentNotice: () => setRecentNotice(null),
    onClearPendingQuestion: (callId) => {
      setSyncState((prev) =>
        prev.pendingQuestion?.callId === callId ? { ...prev, pendingQuestion: null } : prev,
      );
    },
  });

  const {
    stagedFiles,
    submitting,
    answering,
    feedback,
    error: drawerError,
    pickingFilesRef,
    addStagedAttachment,
    removeFile,
    clearStagedFiles,
    handleDropFiles,
    handlePickFiles,
    handleSubmitPrompt,
    handleAnswerQuestion,
    handleAnswerFullQuestion,
  } = actions;

  const switchOrbSessionMode = useCallback(
    (nextMode: OrbSessionMode) => {
      const prevKey = sessionKeyRef.current;
      const nextKey = nextMode.kind === 'session' ? nextMode.target.sessionId : nextMode.kind;
      if (prevKey !== nextKey) {
        draftsBySessionRef.current.set(prevKey, composerDraftRef.current);
        setComposerDraft(draftsBySessionRef.current.get(nextKey) ?? '');
        clearStagedFiles();
        setActionError(null);
      }
      setSessionMode(nextMode);
      setMicroChatRefreshTick((v) => v + 1);
    },
    [clearStagedFiles],
  );

  const combinedError = actionError ?? drawerError;

  useEffect(() => {
    if (!expanded || tab !== 'chat') return undefined;
    if (sessionMode.kind === 'session' && sessionMode.target.workspacePath) {
      setActiveWorkspacePath(sessionMode.target.workspacePath);
      return undefined;
    }
    let cancelled = false;
    void ipc
      .fetchWorkspaces()
      .then((workspaces) => {
        if (cancelled) return;
        const matched = workspaces.find((item) => item.id === activeTarget?.workspaceId) ?? workspaces[0];
        setActiveWorkspacePath(matched?.path ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeTarget?.workspaceId, expanded, sessionMode, tab]);

  const voice = useComposerVoice({
    enabled: prefs.enabled,
    capabilityPending: false,
    workspaceId: activeTarget?.workspaceId ?? null,
    replyDestination: activeTarget?.destination ?? '',
    sessionId: activeTarget?.sessionId ?? '',
    text: composerDraft,
    hasAttachments: stagedFiles.length > 0,
    commit: setComposerDraft,
    mode: 'conversation',
    readAloud: true,
    ensureSession: async () => {
      try {
        return await ensureTargetSession();
      } catch {
        return null;
      }
    },
    onTurn: (nextSessionId) => {
      if (nextSessionId) {
        void ipc.islandNotifySessionChanged(nextSessionId).catch(() => undefined);
      }
      setMicroChatRefreshTick((v) => v + 1);
      setFollowToken((v) => v + 1);
    },
    model: selectedModel ?? '',
    reasoningEffort: selectedEffort ?? undefined,
    disableSpaceHold: true,
  });

  // 同步活跃语音通话归属，确保主窗口收进托盘时不会误挂断悬浮球通话。
  useEffect(() => {
    void ipc.islandSetVoiceActive(voice.phase !== 'idle').catch(() => undefined);
  }, [voice.phase]);

  const { activeAlert, alertExiting, dismissAlert } = useIslandNotificationAlert({
    enabled: prefs.enabled,
    expanded,
    hovered,
    sound: prefs.notificationSound,
    voiceActive: voice.phase !== 'idle',
    onNoticeReceived: (notice) => {
      setRecentNotice(notice);
      setMicroChatRefreshTick((v) => v + 1);
    },
  });

  const handleOpenAlert = useCallback(
    (payload: IslandNotificationPayload) => {
      dismissAlert();
      setRecentNotice(null);
      if (payload.action === 'open_settings') {
        void ipc.islandOpenMain({
          action: 'open_settings',
          settingsSection: payload.settingsSection ?? 'about',
        });
        return;
      }
      if (payload.sessionId) {
        void ipc.islandOpenMain({ action: 'open_session', sessionId: payload.sessionId });
        return;
      }
      revealChatDrawer();
    },
    [dismissAlert, revealChatDrawer],
  );

  const handleCaptureScreen = useCallback(() => {
    if (capturingRef.current) return;
    capturingRef.current = true;
    setActionError(null);
    void ipc
      .screenCaptureRegion()
      .then((res) => {
        if (res.status === 'captured' && res.attachment !== null) {
          if (res.fingerprint) dismissClipboardFingerprint(res.fingerprint);
          addStagedAttachment({ name: res.attachment.name, path: res.attachment.path });
          revealChatDrawer();
          return;
        }
        if (res.status === 'unsupported') {
          setActionError(res.reason ?? '当前环境不支持区域截屏');
          revealChatDrawer();
        }
      })
      .catch((failure: unknown) => {
        setActionError(failure instanceof Error ? failure.message : '区域截屏失败');
        revealChatDrawer();
      })
      .finally(() => {
        capturingRef.current = false;
      });
  }, [addStagedAttachment, revealChatDrawer]);

  const handleStartCall = useCallback(() => {
    setTab('call');
    setExpanded(true);
    if (voice.phase === 'idle') {
      void voice.toggle();
    }
  }, [voice]);

  const triggerWakePayload = useCallback(
    (payload: IslandWakeCallPayload) => {
      const seq = payload.seq ?? 0;
      if (seq > 0 && seq <= lastWakeSeqRef.current) return;
      if (seq > 0) lastWakeSeqRef.current = seq;
      setLastWakeWord(payload.wakeWord || null);
      setTab('call');
      setExpanded(true);
      if (voice.phase === 'idle') {
        void voice.toggle();
      }
    },
    [voice],
  );

  useCompanionBootstrap({
    prefs,
    voicePhase: voice.phase,
    voiceOwner,
    wakeStatus,
    setPrefs,
    setSyncState,
    setVoiceOwner,
    setWakeStatus,
    setRecentNotice,
    activateWakeCall: (payload) => {
      if (payload !== null) triggerWakePayload(payload);
    },
    onToggleQuickAsk: () => {
      if (expandedRef.current) setExpanded(false);
      else revealChatDrawer();
    },
    resolveWakeTarget: async () => {
      try {
        return await ensureTargetSession();
      } catch {
        return null;
      }
    },
  });

  useEffect(() => {
    const onPalette = (): void => {
      revealChatDrawer();
    };
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onPalette);
    return () => window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onPalette);
  }, [revealChatDrawer]);

  // 悬浮球窗口聚焦态快捷键：Alt+Shift+V 通话，Alt+Shift+A / Mod+Alt+A 截屏。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const code = event.code;
      const lower = event.key.toLowerCase();
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && (code === 'KeyV' || lower === 'v')) {
        event.preventDefault();
        handleStartCall();
        return;
      }
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && (code === 'KeyA' || lower === 'a')) {
        event.preventDefault();
        handleCaptureScreen();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && (code === 'KeyA' || lower === 'a')) {
        event.preventDefault();
        handleCaptureScreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCaptureScreen, handleStartCall]);

  useEffect(() => {
    let dispose: (() => void) | null = null;
    let cancelled = false;
    void ipc
      .listenIslandMenuAction((action) => {
        if (action === 'chat') revealChatDrawer();
        else if (action === 'call') handleStartCall();
        else if (action === 'snip') handleCaptureScreen();
      })
      .then((fn) => {
        if (cancelled) fn();
        else dispose = fn;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [handleCaptureScreen, handleStartCall, revealChatDrawer]);

  const handleInterruptTurn = useCallback(() => {
    const sessionId = activeTarget?.sessionId;
    if (!sessionId || interrupting) return;
    setInterrupting(true);
    void ipc
      .conversationInterrupt(sessionId)
      .catch(() => undefined)
      .finally(() => setInterrupting(false));
  }, [activeTarget?.sessionId, interrupting]);

  const handleWorkingStateChange = useCallback((working: boolean, canInterrupt: boolean) => {
    setDrawerWorking((prev) => (prev === working ? prev : working));
    setDrawerCanInterrupt((prev) => (prev === canInterrupt ? prev : canInterrupt));
  }, []);

  const { tucked } = useCompanionSurfaceLayout({
    drawerPinned: prefs.drawerPinned,
    autoSleep: prefs.autoSleep === true,
    hovered,
    dragOver,
    dragging,
    expanded,
    tab,
    activeAlertSeq: activeAlert?.seq ?? null,
    hasAlert: activeAlert !== null,
    recentNotice,
    hasDraft,
    submitting,
    answering,
    pickingFilesRef,
    stagedCount: stagedFiles.length,
    error: combinedError,
    voicePhase: voice.phase,
    drawerRef,
    alertRef,
    working: drawerWorking,
    canInterrupt: drawerCanInterrupt,
    onInterruptTurn: handleInterruptTurn,
    setHovered,
    setExpanded,
    lastReportedSurfaceRef,
    syncState,
  });

  const handleOpenNativeMenu = useCallback(() => {
    void ipc.islandShowContextMenu().catch(() => undefined);
  }, []);

  const displayName = persona.name || 'Axon';
  const mood = deriveIslandMood(voice.phase, syncState);
  const pillStatusLine = derivePillStatusLine(voice.phase, syncState, recentNotice, wakeStatus);
  const tuckSide = resolveTuckSide(prefs.assistantPosition?.xPermille);
  const quickShortcutLabel =
    prefs.quickShortcut === 'off'
      ? null
      : quickShortcutPresetLabel(prefs.quickShortcut ?? 'alt-shift-space');
  void voiceOwner;

  return (
    <div
      onDragEnter={(event) => {
        event.preventDefault();
        dragDepthRef.current += 1;
        if (!dragOver) setDragOver(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepthRef.current = 0;
        setDragOver(false);
        if (event.dataTransfer.files.length > 0) void handleDropFiles(event.dataTransfer.files);
      }}
      onMouseEnter={() => {
        if (!expanded && activeAlert === null) setHovered(true);
      }}
      onMouseLeave={() => setHovered(false)}
      className={`h-full w-full ${tucked ? 'p-0' : 'p-[18px]'} flex items-center justify-center overflow-clip`}
    >
      {expanded && <TextSelectionMenuHost />}
      {expanded ? (
        <IslandDrawer
          visuals={persona.visuals}
          name={displayName}
          mood={mood}
          tab={tab}
          sessionMode={sessionMode.kind}
          sessionLabel={sessionLabel}
          onFollowMainSession={() => switchOrbSessionMode({ kind: 'follow-main' })}
          onSelectOrbSession={(target) => switchOrbSessionMode({ kind: 'session', target })}
          onNewChat={() => switchOrbSessionMode({ kind: 'new' })}
          active={prefs.enabled}
          draggable={prefs.draggable}
          dragActive={dragOver}
          onTabChange={setTab}
          syncState={syncState}
          activeWorkspaceId={activeTarget?.workspaceId ?? null}
          activeWorkspacePath={activeWorkspacePath}
          activeSessionId={activeTarget?.sessionId ?? ''}
          microChatRefreshTick={microChatRefreshTick}
          followToken={followToken}
          recentNotice={recentNotice}
          voice={voice}
          wakeStatus={wakeStatus}
          lastWakeWord={lastWakeWord}
          stagedFiles={stagedFiles}
          submitting={submitting}
          answering={answering}
          feedback={feedback}
          error={combinedError}
          drawerRef={drawerRef}
          composerDraft={composerDraft}
          onComposerDraftChange={setComposerDraft}
          selectedModel={selectedModel}
          onSelectedModelChange={(value) => {
            setSelectedModel(value);
            if (value !== null) setPersistedModel(value);
          }}
          selectedEffort={selectedEffort}
          onSelectedEffortChange={(value) => {
            setSelectedEffort(value);
            if (value !== null) setPersistedEffort(value);
          }}
          persistedModel={persistedModel}
          persistedEffort={persistedEffort}
          onDraftPresenceChange={setHasDraft}
          onPickFiles={() => void handlePickFiles()}
          onCaptureScreen={handleCaptureScreen}
          onStageClipboardImage={(staged, prompt) => {
            if (prompt) {
              void handleSubmitPrompt(prompt, { extraAttachments: [staged.path] }).then((ok) => {
                if (ok) {
                  setMicroChatRefreshTick((v) => v + 1);
                  setFollowToken((v) => v + 1);
                }
              });
            } else {
              addStagedAttachment(staged);
            }
          }}
          onPasteFiles={(files) => void handleDropFiles(files)}
          onRemoveFile={removeFile}
          onSubmitPrompt={async (text, options) => {
            setActionError(null);
            const ok = await handleSubmitPrompt(text, options);
            if (ok) {
              setMicroChatRefreshTick((v) => v + 1);
              setFollowToken((v) => v + 1);
            }
            return ok;
          }}
          onAnswerQuestion={handleAnswerQuestion}
          onAnswerFullQuestion={handleAnswerFullQuestion}
          onOpenNoticeSession={(sessionId) => {
            setRecentNotice(null);
            setExpanded(false);
            void ipc.islandOpenMain({ action: 'open_session', sessionId });
          }}
          onOpenNoticeSettings={(section) => {
            setRecentNotice(null);
            setExpanded(false);
            void ipc.islandOpenMain({ action: 'open_settings', settingsSection: section });
          }}
          onDismissNotice={() => setRecentNotice(null)}
          onInterruptTurn={handleInterruptTurn}
          interrupting={interrupting}
          pinned={prefs.drawerPinned}
          onTogglePinned={() => {
            const next = { ...prefs, drawerPinned: !prefs.drawerPinned };
            setPrefs(next);
            void ipc.desktopSetIslandPreferences(next).catch(() => undefined);
          }}
          onBeginDrag={() => void ipc.islandBeginDrag()}
          onEndDrag={() => void ipc.islandEndDrag()}
          onResetPosition={() => void ipc.desktopResetIslandPosition()}
          onOpenMain={handleOpenMain}
          onCollapse={() => setExpanded(false)}
          onHeaderContextMenu={handleOpenNativeMenu}
          onWorkingStateChange={handleWorkingStateChange}
        />
      ) : activeAlert !== null ? (
        <IslandAlertCard
          visuals={persona.visuals}
          name={displayName}
          active={prefs.enabled}
          notice={activeAlert}
          exiting={alertExiting}
          cardRef={alertRef}
          onOpen={handleOpenAlert}
          onDismiss={dismissAlert}
        />
      ) : (
        <DesktopAssistant
          visuals={persona.visuals}
          name={displayName}
          mood={mood}
          statusLine={pillStatusLine}
          active={prefs.enabled}
          wakeListening={wakeStatus.state === 'listening'}
          quickShortcutLabel={quickShortcutLabel}
          draggable={prefs.draggable}
          bubbleText={syncState.pendingQuestion ? '等待你的确认' : recentNotice?.title ?? null}
          hovered={hovered}
          tucked={tucked}
          tuckSide={tuckSide}
          onDraggingChange={setDragging}
          onExpandChat={revealChatDrawer}
          onStartCall={handleStartCall}
          onCaptureScreen={handleCaptureScreen}
          onBeginDrag={() => void ipc.islandBeginDrag()}
          onEndDrag={() => void ipc.islandEndDrag()}
          onOpenNativeMenu={handleOpenNativeMenu}
        />
      )}
    </div>
  );
};

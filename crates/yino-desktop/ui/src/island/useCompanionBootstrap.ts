import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react';
import { isDesktopHost } from '@yino/ui-core/backend';
import * as ipc from '@yino/ui-core/ipc';
import type { IslandRuntimeSyncState, IslandWakeCallPayload } from '@yino/ui-core/ipcPreferences';
import { listenSessionActivity } from '@yino/ui-core/sessionEvents';
import {
  applyGlobalPresentationMode,
  hydrateGlobalPresentationMode,
} from '@yino/ui-core/presentationMode';
import {
  applyTheme,
  cachedTheme,
  currentThemePreference,
  normalizeThemeId,
} from '@yino/ui-core/theme';
import { startWakeWordListener, type WakeListenerStatus } from '@yino/ui-core/speech/wakeWord';
import type { IslandPreferences } from '@yino/ui-core/types';
import { OPEN_COMMAND_PALETTE_EVENT } from '../desktopGuards';
import type { IslandRecentNotice } from './IslandDrawer';

/** 桌面原生拖放到悬浮球窗口的文件载荷。 */
export interface NativeIslandDropPayload {
  attachments: Array<{ name: string; path: string }>;
  directories: string[];
  errors: string[];
}

/*
 * 独立灵动岛窗口的启动水合、跨窗口事件订阅与唤醒词监听生命周期 Hook。
 * 从 CompanionIslandApp 拆出，确保根组件保持清晰可读且远低于 700 行硬限。
 */

export function useCompanionBootstrap(params: {
  prefs: IslandPreferences;
  voicePhase: string;
  voiceOwner: string | null;
  wakeStatus: WakeListenerStatus;
  setPrefs: Dispatch<SetStateAction<IslandPreferences>>;
  setSyncState: Dispatch<SetStateAction<IslandRuntimeSyncState>>;
  setVoiceOwner: Dispatch<SetStateAction<string | null>>;
  setWakeStatus: Dispatch<SetStateAction<WakeListenerStatus>>;
  setRecentNotice: Dispatch<SetStateAction<IslandRecentNotice | null>>;
  activateWakeCall: (payload: IslandWakeCallPayload | null) => void;
  onToggleQuickAsk?: () => void;
  onInitialComposerPrefs?: (model: string | null, effort: string | null) => void;
  onDragOverChange?: (dragging: boolean) => void;
  onNativeFilesDropped?: (payload: NativeIslandDropPayload) => void;
  onRevealChatDrawer?: () => void;
  onStartCall?: () => void;
  onCaptureScreen?: () => void;
  resolveWakeTarget: () => Promise<{
    workspaceId: string;
    sessionId: string;
    replyDestination: string;
  } | null>;
}): { hydrationRef: React.MutableRefObject<Promise<void>> } {
  const hydrationRef = useRef<Promise<void>>(Promise.resolve());
  const resolveWakeTargetRef = useRef(params.resolveWakeTarget);
  resolveWakeTargetRef.current = params.resolveWakeTarget;
  const activateWakeCallRef = useRef(params.activateWakeCall);
  activateWakeCallRef.current = params.activateWakeCall;
  const onToggleQuickAskRef = useRef(params.onToggleQuickAsk);
  onToggleQuickAskRef.current = params.onToggleQuickAsk;
  const onInitialComposerPrefsRef = useRef(params.onInitialComposerPrefs);
  onInitialComposerPrefsRef.current = params.onInitialComposerPrefs;
  const onDragOverChangeRef = useRef(params.onDragOverChange);
  onDragOverChangeRef.current = params.onDragOverChange;
  const onNativeFilesDroppedRef = useRef(params.onNativeFilesDropped);
  onNativeFilesDroppedRef.current = params.onNativeFilesDropped;
  const onRevealChatDrawerRef = useRef(params.onRevealChatDrawer);
  onRevealChatDrawerRef.current = params.onRevealChatDrawer;
  const onStartCallRef = useRef(params.onStartCall);
  onStartCallRef.current = params.onStartCall;
  const onCaptureScreenRef = useRef(params.onCaptureScreen);
  onCaptureScreenRef.current = params.onCaptureScreen;

  /* 向「设置 › 灵动岛」广播语音唤醒监听器的实时状态。 */
  useEffect(() => {
    void ipc.islandSyncWakeStatus(params.wakeStatus).catch(() => undefined);
  }, [params.wakeStatus]);

  /* 主题、偏好、运行态摘要、唤醒、语音归属、人格刷新、快捷唤出与轮次完成通知订阅 + 单次合并首帧水合。 */
  useEffect(() => {
    let cancelled = false;
    const hydrate = async (): Promise<void> => {
      const [prefResult, stateResult, ownerResult] = await Promise.all([
        ipc.desktopPreferences().catch(() => null),
        ipc.islandGetState().catch(() => null),
        ipc.voiceActiveOwner().catch(() => null),
      ]);
      if (cancelled) return;
      if (prefResult !== null) {
        const theme = normalizeThemeId(prefResult.theme);
        if (cachedTheme() !== theme || currentThemePreference() !== theme) applyTheme(theme);
        hydrateGlobalPresentationMode(prefResult.presentationMode);
        if (prefResult.island !== undefined) params.setPrefs(prefResult.island);
        onInitialComposerPrefsRef.current?.(
          prefResult.composerModel ?? null,
          prefResult.composerReasoningEffort ?? null,
        );
      }
      if (stateResult !== null && typeof stateResult === 'object') {
        params.setSyncState((prev) => ({ ...prev, ...stateResult }));
      }
      params.setVoiceOwner(typeof ownerResult === 'string' ? ownerResult : null);
      const pendingWake = await ipc.islandNotifyReady().catch(() => null);
      if (!cancelled && pendingWake !== null) {
        activateWakeCallRef.current(pendingWake);
      }
    };
    hydrationRef.current = hydrate();

    const disposers: (() => void)[] = [];
    const register = (promise: Promise<() => void>): void => {
      void promise
        .then((dispose) => {
          if (cancelled) dispose();
          else disposers.push(dispose);
        })
        .catch(() => undefined);
    };

    register(ipc.listenThemeChanged((theme) => applyTheme(theme)));
    register(
      ipc.listenPresentationModeChanged((mode) => {
        if (!cancelled) applyGlobalPresentationMode(mode);
      }),
    );
    register(
      ipc.listenIslandPreferencesChanged((next) => {
        if (!cancelled) params.setPrefs(next);
      }),
    );
    register(
      ipc.listenIslandState((next) => {
        if (!cancelled) params.setSyncState(next);
      }),
    );
    register(
      ipc.listenIslandWakeCall((payload) => {
        if (!cancelled) activateWakeCallRef.current(payload);
      }),
    );
    register(
      ipc.listenVoiceOwnerChanged((owner) => {
        if (!cancelled) params.setVoiceOwner(owner);
      }),
    );
    register(
      listenSessionActivity((activity) => {
        if (cancelled) return;
        if (
          activity.status === 'completed' ||
          activity.status === 'failed' ||
          activity.status === 'interrupted'
        ) {
          params.setRecentNotice({
            status: activity.status,
            title: activity.title || '会话已更新',
            sessionId: activity.sessionId,
          });
        }
      }),
    );

    register(
      ipc.listenIslandToggleQuickAsk(() => {
        if (!cancelled) onToggleQuickAskRef.current?.();
      }),
    );

    register(
      ipc.listenIslandMenuAction((action) => {
        if (cancelled) return;
        if (action === 'chat') onRevealChatDrawerRef.current?.();
        else if (action === 'call') onStartCallRef.current?.();
        else if (action === 'snip') onCaptureScreenRef.current?.();
      }),
    );

    if (isDesktopHost()) {
      void import('@tauri-apps/api/event')
        .then(async ({ listen }) => {
          const stopDrag = await listen<boolean>('yino://native-drag-state', (event) => {
            if (!cancelled) onDragOverChangeRef.current?.(event.payload === true);
          });
          if (cancelled) stopDrag();
          else disposers.push(stopDrag);

          const stopDrop = await listen<NativeIslandDropPayload>('yino://native-files-dropped', (event) => {
            if (!cancelled) onNativeFilesDroppedRef.current?.(event.payload);
          });
          if (cancelled) stopDrop();
          else disposers.push(stopDrop);
        })
        .catch(() => undefined);
    }

    const onPalette = (): void => {
      onRevealChatDrawerRef.current?.();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      const code = event.code;
      const lower = event.key.toLowerCase();
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && (code === 'KeyV' || lower === 'v')) {
        event.preventDefault();
        onStartCallRef.current?.();
        return;
      }
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && (code === 'KeyA' || lower === 'a')) {
        event.preventDefault();
        onCaptureScreenRef.current?.();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && (code === 'KeyA' || lower === 'a')) {
        event.preventDefault();
        onCaptureScreenRef.current?.();
      }
    };
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onPalette);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      cancelled = true;
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onPalette);
      window.removeEventListener('keydown', onKeyDown);
      for (const dispose of disposers) dispose();
    };
  }, []);

  /* 按内容稳定化唤醒词数组引用：拖拽/换边等无关偏好更新绝不重启麦克风监听。 */
  const wakeWordsKey = params.prefs.wakeWords.join('\n');
  const stableWakeWords = useMemo(
    () => (wakeWordsKey.length > 0 ? wakeWordsKey.split('\n') : []),
    [wakeWordsKey],
  );

  /* 仅当主窗口持有语音会话时才暂停唤醒监听。 */
  const mainVoiceBusy = params.voiceOwner === 'main';

  useEffect(() => {
    if (!params.prefs.enabled || !params.prefs.wakeWordEnabled || stableWakeWords.length === 0) {
      params.setWakeStatus({ state: 'off', engine: 'none', detail: '未开启语音唤醒' });
      return;
    }
    if (params.voicePhase !== 'idle' || mainVoiceBusy) {
      params.setWakeStatus({ state: 'paused', engine: 'none', detail: '通话中已暂停唤醒监听' });
      return;
    }
    const stop = startWakeWordListener({
      wakeWords: stableWakeWords,
      resolveTarget: async () => {
        try {
          return await resolveWakeTargetRef.current();
        } catch {
          return null;
        }
      },
      onWake: (word) => {
        void ipc.islandTriggerWakeCall({ wakeWord: word, source: 'voice-wake' });
      },
      onStatus: params.setWakeStatus,
    });
    return () => stop();
  }, [mainVoiceBusy, params.prefs.enabled, params.prefs.wakeWordEnabled, stableWakeWords, params.voicePhase]);

  return { hydrationRef };
}

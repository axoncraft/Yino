import { useEffect, useRef, useState } from 'react';
import * as ipc from '@axon/ui-core/ipc';
import {
  MAX_MICRO_CHAT_TURNS,
  applyFrameToMicroTurn,
  buildMicroTurnFromHistory,
  windowMicroTurns,
  type MicroChatTurn,
} from './microChatModel';

/*
 * 悬浮球抽屉微对话数据 Hook：
 * - 仅在抽屉展开且处于对话视图时订阅活跃轮次与 `session-turns:`，折叠立即退订释放内存；
 * - 经桌面端 `StreamWindowRouter` 租约计数，收起时绝不误杀主窗口订阅；
 * - 对已完结历史轮做轻量 FIFO 缓存，避免多会话频繁刷新时重复拉取历史帧；
 * - 存在排队并发轮次时优先订阅最早的运行中轮，收口后再自动推进下一轮。
 */

const COMPLETED_CACHE_LIMIT = 24;

export interface UseIslandMicroChatParams {
  active: boolean;
  workspaceId: string | null;
  sessionId: string | null;
  sessionTitle: string | null;
  refreshTick: number;
}

export interface IslandMicroChatState {
  turns: MicroChatTurn[];
  hasEarlier: boolean;
  loading: boolean;
  working: boolean;
  workingPrimary: string | null;
  startedAtMs: number | null;
  sessionModel: string | null;
}

export function useIslandMicroChat({
  active,
  workspaceId,
  sessionId,
  sessionTitle,
  refreshTick,
}: UseIslandMicroChatParams): IslandMicroChatState {
  const [turns, setTurns] = useState<MicroChatTurn[]>([]);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loading, setLoading] = useState(false);
  const subscribedIdRef = useRef<string | null>(null);
  const subscribedTurnsIdRef = useRef<string | null>(null);
  const completedCacheRef = useRef<Map<string, MicroChatTurn>>(new Map());
  const sessionTitleRef = useRef<string | null>(sessionTitle);
  sessionTitleRef.current = sessionTitle;

  useEffect(() => {
    if (!active || !workspaceId || !sessionId) {
      setTurns([]);
      setHasEarlier(false);
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    let disposeStream: (() => void) | null = null;
    let rehydrateTimer: number | null = null;

    const releaseInteractionWatch = (): void => {
      const subId = subscribedIdRef.current;
      if (subId !== null) {
        subscribedIdRef.current = null;
        void ipc.conversationUnsubscribe(subId).catch(() => undefined);
      }
    };

    const releaseTurnsWatch = (): void => {
      const subId = subscribedTurnsIdRef.current;
      if (subId !== null) {
        subscribedTurnsIdRef.current = null;
        void ipc.conversationUnsubscribe(subId).catch(() => undefined);
      }
    };

    const scheduleRehydrate = (): void => {
      if (cancelled || rehydrateTimer !== null) return;
      rehydrateTimer = window.setTimeout(() => {
        rehydrateTimer = null;
        if (!cancelled) void hydrate();
      }, 150);
    };

    const cacheCompleted = (turn: MicroChatTurn): void => {
      if (turn.streaming) return;
      const cache = completedCacheRef.current;
      const key = `${sessionId}:${turn.interactionId}`;
      cache.delete(key);
      cache.set(key, turn);
      if (cache.size > COMPLETED_CACHE_LIMIT) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
    };

    const hydrate = async (): Promise<void> => {
      setLoading(true);
      try {
        const history = await ipc.conversationHistory(sessionId, MAX_MICRO_CHAT_TURNS);
        if (cancelled) return;
        const chronological = history.interactions ?? [];
        setHasEarlier(Boolean(history.hasMore));
        const latestTail = history.latestTailPage ?? null;
        const cache = completedCacheRef.current;

        const hydrated: MicroChatTurn[] = [];
        const fetchPlans: Array<{
          idx: number;
          item: (typeof chronological)[number];
          isActive: boolean;
          isQueued: boolean;
        }> = [];

        for (let idx = 0; idx < chronological.length; idx += 1) {
          const item = chronological[idx];
          const isActive = item.status === 'processing' || item.status === 'running';
          const isQueued = item.status === 'received' || item.status === 'queued';
          const cached = !isActive && !isQueued ? cache.get(`${sessionId}:${item.interactionId}`) : undefined;
          if (cached !== undefined) {
            hydrated[idx] = cached;
          } else {
            fetchPlans.push({ idx, item, isActive, isQueued });
          }
        }

        const fetchedPages = await Promise.all(
          fetchPlans.map(({ idx, item }) => {
            const isLast = idx === chronological.length - 1;
            if (isLast && latestTail !== null && latestTail.interactionId === item.interactionId) {
              return Promise.resolve(latestTail);
            }
            return ipc
              .conversationHistoryEvents(item.interactionId, 0, 140, true)
              .catch(() => null);
          }),
        );
        if (cancelled) return;

        let activeTarget: { interactionId: string; tailCursor: string | null } | null = null;
        let queuedTarget: { interactionId: string; tailCursor: string | null } | null = null;

        for (let i = 0; i < fetchPlans.length; i += 1) {
          const { idx, item, isActive, isQueued } = fetchPlans[i];
          const page = fetchedPages[i];
          const events = page?.events ?? [];
          const built = buildMicroTurnFromHistory(
            item.interactionId,
            events,
            '',
            isActive || isQueued,
            typeof item.receivedAtMs === 'number' && item.receivedAtMs > 0
              ? item.receivedAtMs
              : null,
            isQueued && !isActive ? '排队等待中' : isActive ? '准备中' : null,
          );
          hydrated[idx] = built;
          if (!isActive && !isQueued) {
            cacheCompleted(built);
          } else if (isActive && activeTarget === null) {
            activeTarget = {
              interactionId: item.interactionId,
              tailCursor: page?.tailCursor ?? null,
            };
          } else if (isQueued && queuedTarget === null) {
            queuedTarget = {
              interactionId: item.interactionId,
              tailCursor: page?.tailCursor ?? null,
            };
          }
        }

        const watchTarget = activeTarget ?? queuedTarget;
        const nextTurns = windowMicroTurns(hydrated);
        setTurns(nextTurns);
        setLoading(false);

        const targetSubId = watchTarget !== null ? `interaction:${watchTarget.interactionId}` : null;
        const turnsSubId = `session-turns:${sessionId}`;

        if (subscribedIdRef.current !== targetSubId) {
          releaseInteractionWatch();
        }

        if (disposeStream === null) {
          disposeStream = await ipc.listenConversation((event) => {
            if (cancelled) return;
            if (event.subscribeId === turnsSubId && event.kind === 'frame') {
              scheduleRehydrate();
              return;
            }
            const currentSub = subscribedIdRef.current;
            if (currentSub === null || event.subscribeId !== currentSub || event.kind !== 'frame') {
              return;
            }
            const currentInteractionId = currentSub.slice('interaction:'.length);
            let ended = false;
            let hasOtherStreaming = false;
            setTurns((prev) => {
              const idx = prev.findIndex((t) => t.interactionId === currentInteractionId);
              if (idx < 0) return prev;
              const prevTurn = prev[idx];
              const updated = applyFrameToMicroTurn(prevTurn, event.eventType, event.payloadJson);
              if (prevTurn.streaming && !updated.streaming) {
                ended = true;
                cacheCompleted(updated);
                hasOtherStreaming = prev.some((t, i) => i !== idx && t.streaming);
              }
              const next = prev.slice();
              next[idx] = updated;
              return next;
            });
            if (ended) {
              releaseInteractionWatch();
              if (hasOtherStreaming) scheduleRehydrate();
            }
          });
          if (cancelled) {
            disposeStream();
            disposeStream = null;
            return;
          }
        }

        if (subscribedTurnsIdRef.current !== turnsSubId) {
          releaseTurnsWatch();
          subscribedTurnsIdRef.current = turnsSubId;
          await ipc.conversationWatchTurns(workspaceId, sessionId).catch(() => undefined);
        }

        if (watchTarget !== null && targetSubId !== null && subscribedIdRef.current !== targetSubId) {
          subscribedIdRef.current = targetSubId;
          await ipc
            .conversationWatch(
              workspaceId,
              watchTarget.interactionId,
              watchTarget.tailCursor,
              sessionId,
              sessionTitleRef.current ?? null,
            )
            .catch(() => undefined);
        }
      } catch {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void hydrate();

    return () => {
      cancelled = true;
      if (rehydrateTimer !== null) {
        window.clearTimeout(rehydrateTimer);
        rehydrateTimer = null;
      }
      disposeStream?.();
      disposeStream = null;
      releaseInteractionWatch();
      releaseTurnsWatch();
    };
  }, [active, refreshTick, sessionId, workspaceId]);

  let runningTurn: MicroChatTurn | null = null;
  let sessionModel: string | null = null;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (runningTurn === null && turn.streaming) {
      runningTurn = turn;
    }
    if (sessionModel === null && turn.model !== null) {
      sessionModel = turn.model;
    }
    if (runningTurn !== null && sessionModel !== null) break;
  }

  const working = runningTurn !== null;
  const workingPrimary = runningTurn ? (runningTurn.workingStage || '准备中') : null;

  return {
    turns,
    hasEarlier,
    loading,
    working,
    workingPrimary,
    startedAtMs: runningTurn?.startedAtMs ?? null,
    sessionModel,
  };
}

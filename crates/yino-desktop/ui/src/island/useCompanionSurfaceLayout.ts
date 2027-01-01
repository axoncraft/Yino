import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as ipc from '@yino/ui-core/ipc';
import type { IslandRuntimeSyncState } from '@yino/ui-core/ipcPreferences';
import type { DrawerSize } from '@yino/ui-core/types';
import { isMediaDownloadActive } from '@yino/ui-core/components/conversation/mediaDownload';
import { useMeasuredIslandHeight } from './useIslandNotificationAlert';
import { shouldTuckAssistant } from './assistantTuckModel';
import { computeAssistantStage } from './assistantStageModel';
import type { AssistantStage } from './assistantStageModel';
import type { IslandRecentNotice } from './IslandDrawer';

const MIN_MEASURED_HEIGHT = 300;
const MAX_MEASURED_HEIGHT = 860;
const MIN_ALERT_HEIGHT = 68;
const MAX_ALERT_HEIGHT = 132;
const MAIN_FOCUS_TUCK_DELAY_MS = 260;
const IDLE_TUCK_DELAY_MS = 3_500;
const HOVER_LEAVE_TUCK_DELAY_MS = 650;
const TUCK_OUT_GLIDE_MS = 170;
const EMERGE_GLIDE_MS = 240;

/**
 * 头像悬浮球四态窗口尺寸与边缘探头自动隐藏状态机（收起 / 边缘探头 / 消息横幅 / 展开抽屉）。
 *
 * 贴边与滑出采用视口门控 + 滑出预备帧（tuckingOut）+ 滑入动画（emergingFromEdge），
 * 避免在 28x56 的贴边窗口里提前渲染收起态舞台导致闪屏。
 * 视口门控阈值为 60px：贴边外框宽 28px，而紧贴内容的收起态最小外框宽 92px。
 */
export function useCompanionSurfaceLayout(params: {
  drawerPinned?: boolean;
  autoSleep?: boolean;
  drawerSize?: DrawerSize | null;
  resizing?: boolean;
  hovered: boolean;
  dragOver?: boolean;
  dragging?: boolean;
  expanded: boolean;
  tab: 'chat' | 'activity' | 'call';
  activeAlertSeq: number | null;
  hasAlert: boolean;
  recentNotice: IslandRecentNotice | null;
  hasDraft: boolean;
  submitting: boolean;
  answering: boolean;
  pickingFilesRef: React.MutableRefObject<boolean>;
  stagedCount: number;
  error: string | null;
  voicePhase: string;
  drawerRef: React.RefObject<HTMLDivElement | null>;
  alertRef: React.RefObject<HTMLDivElement | null>;
  working?: boolean;
  canInterrupt?: boolean;
  onInterruptTurn?: () => void;
  setHovered: (v: boolean) => void;
  setExpanded: (v: boolean) => void;
  lastReportedSurfaceRef: React.MutableRefObject<string>;
  syncState: IslandRuntimeSyncState;
  xPermille?: number;
  hasBubble: boolean;
}): {
  tucked: boolean;
  tuckingOut: boolean;
  emergingFromEdge: boolean;
  edgePeek: boolean;
  stage: AssistantStage;
  bubbleRef: React.RefObject<HTMLDivElement | null>;
  onFanLabelVisibleChange: (visible: boolean) => void;
} {
  const {
    drawerPinned,
    autoSleep = false,
    drawerSize = null,
    resizing = false,
    hovered,
    dragOver = false,
    dragging = false,
    expanded,
    tab,
    activeAlertSeq,
    hasAlert,
    recentNotice,
    hasDraft,
    submitting,
    answering,
    pickingFilesRef,
    stagedCount,
    error,
    voicePhase,
    drawerRef,
    alertRef,
    working = false,
    canInterrupt = false,
    onInterruptTurn,
    setHovered,
    setExpanded,
    lastReportedSurfaceRef,
    syncState,
    xPermille,
    hasBubble,
  } = params;
  const expandedAtRef = useRef(0);
  const [tucked, setTucked] = useState(false);
  const [tuckingOut, setTuckingOut] = useState(false);
  const [emergingFromEdge, setEmergingFromEdge] = useState(false);
  const [edgePeek, setEdgePeek] = useState(false);
  const [fanLabelOpen, setFanLabelOpen] = useState(false);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const [bubbleSize, setBubbleSize] = useState<{ w: number; h: number } | null>(null);
  const wasHoveredRef = useRef(false);
  const [viewportCompact, setViewportCompact] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 60 : false,
  );
  const prevCompactRef = useRef(viewportCompact);

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncViewport = (): void => {
      const compact = window.innerWidth < 60;
      setViewportCompact((prev) => (prev === compact ? prev : compact));
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  useEffect(() => {
    const wasCompact = prevCompactRef.current;
    prevCompactRef.current = viewportCompact;
    if (wasCompact && !viewportCompact && !expanded && !hasAlert) {
      setEmergingFromEdge(true);
      const timer = window.setTimeout(() => setEmergingFromEdge(false), EMERGE_GLIDE_MS);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [expanded, hasAlert, viewportCompact]);

  const mainFocused = syncState.mainFocused === true;
  const wantsTuck = shouldTuckAssistant({
    expanded,
    hasAlert,
    hovered,
    dragOver,
    dragging,
    voiceActive: voicePhase !== 'idle',
    mainFocused,
    autoSleep,
    working: syncState.working || (syncState.runningSessionCount ?? 0) > 0 || working,
    hasPendingQuestion: syncState.pendingQuestion !== null,
  });

  useEffect(() => {
    if (dragging || resizing) {
      setTuckingOut(false);
      setTucked(false);
      setEdgePeek(false);
      return undefined;
    }
    if (hovered) {
      setTuckingOut(false);
      if (tucked) {
        setTucked(false);
        setEdgePeek(true);
      }
      wasHoveredRef.current = true;
      return undefined;
    }
    if (!wantsTuck) {
      setTuckingOut(false);
      setTucked(false);
      setEdgePeek(false);
      wasHoveredRef.current = false;
      return undefined;
    }
    if (tucked) return undefined;
    const delayMs = wasHoveredRef.current
      ? HOVER_LEAVE_TUCK_DELAY_MS
      : mainFocused
        ? MAIN_FOCUS_TUCK_DELAY_MS
        : IDLE_TUCK_DELAY_MS;
    let glideTimer: number | null = null;
    const timer = window.setTimeout(() => {
      setTuckingOut(true);
      glideTimer = window.setTimeout(() => {
        setTuckingOut(false);
        setTucked(true);
        setEdgePeek(false);
        wasHoveredRef.current = false;
      }, TUCK_OUT_GLIDE_MS);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      if (glideTimer !== null) window.clearTimeout(glideTimer);
    };
  }, [dragging, hovered, mainFocused, resizing, tucked, wantsTuck]);

  const measuredHeight = useMeasuredIslandHeight(
    expanded && drawerSize === null && !resizing,
    drawerRef,
    MIN_MEASURED_HEIGHT,
    MAX_MEASURED_HEIGHT,
    tab,
  );
  const alertHeight = useMeasuredIslandHeight(
    !expanded && hasAlert,
    alertRef,
    MIN_ALERT_HEIGHT,
    MAX_ALERT_HEIGHT,
    activeAlertSeq ?? 0,
  );

  useEffect(() => {
    if (!expanded) return undefined;
    setHovered(false);
    expandedAtRef.current = Date.now();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.isComposing && voicePhase === 'idle') {
        event.preventDefault();
        if (working && canInterrupt && onInterruptTurn) {
          onInterruptTurn();
        } else {
          setExpanded(false);
        }
      }
    };
    const onBlur = (): void => {
      if (drawerPinned || resizing || Date.now() - expandedAtRef.current < 320) return;
      const canAutoCollapse =
        tab === 'chat' &&
        !hasDraft &&
        !submitting &&
        !answering &&
        !pickingFilesRef.current &&
        !isMediaDownloadActive() &&
        stagedCount === 0 &&
        recentNotice === null &&
        error === null &&
        syncState.pendingQuestion === null &&
        voicePhase === 'idle';
      if (canAutoCollapse) {
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    answering,
    canInterrupt,
    drawerPinned,
    error,
    expanded,
    hasDraft,
    onInterruptTurn,
    pickingFilesRef,
    recentNotice,
    resizing,
    setExpanded,
    stagedCount,
    submitting,
    syncState.pendingQuestion,
    tab,
    voicePhase,
    working,
  ]);

  useEffect(() => {
    const clearHover = (): void => setHovered(false);
    document.addEventListener('mouseleave', clearHover);
    window.addEventListener('blur', clearHover);
    return () => {
      document.removeEventListener('mouseleave', clearHover);
      window.removeEventListener('blur', clearHover);
    };
  }, [setHovered]);

  const isCollapsedSurface = !expanded && !hasAlert;
  const isTuckedSurface = isCollapsedSurface && (tucked || viewportCompact);
  const isTuckingOutSurface = isCollapsedSurface && tuckingOut;
  const fanOpen = isCollapsedSurface && hovered && !isTuckingOutSurface && !isTuckedSurface;
  const effectiveFanLabel = fanOpen && fanLabelOpen;
  const effectiveHasBubble =
    isCollapsedSurface && !isTuckedSurface && !isTuckingOutSurface && !fanOpen && hasBubble;

  useEffect(() => {
    if (!fanOpen) setFanLabelOpen(false);
  }, [fanOpen]);

  useLayoutEffect(() => {
    const el = bubbleRef.current;
    if (!effectiveHasBubble || el === null) {
      setBubbleSize((prev) => (prev === null ? prev : null));
      return undefined;
    }
    const measure = (): void => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w > 0 && h > 0) {
        setBubbleSize((prev) => (prev !== null && prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [effectiveHasBubble]);

  const stage = computeAssistantStage({
    fanOpen,
    fanLabel: effectiveFanLabel,
    bubbleWidth: bubbleSize?.w,
    bubbleHeight: bubbleSize?.h,
    fanSide: (xPermille ?? 9_800) < 1_500 ? 'right' : 'left',
  });

  useEffect(() => {
    if (resizing) return;
    const showingAlert = !expanded && hasAlert;
    const isTucked = !expanded && !showingAlert && tucked;
    const isEdgePeek = !expanded && !showingAlert && !isTucked && edgePeek;
    const isCollapsedTarget = !expanded && !showingAlert && !isTucked;
    if (expanded && drawerSize === null && measuredHeight === null) return;
    if (!expanded && hasAlert && alertHeight === null) return;
    const width = expanded && drawerSize !== null ? drawerSize.width : undefined;
    const height = expanded
      ? (drawerSize?.height ?? measuredHeight ?? 368)
      : hasAlert
        ? (alertHeight ?? 80)
        : 0;
    const bubbleSig = isCollapsedTarget && bubbleSize !== null ? `${bubbleSize.w}x${bubbleSize.h}` : '';
    const signature = `${expanded ? '1' : '0'}:${showingAlert ? '1' : '0'}:${isTucked ? '1' : '0'}:${isEdgePeek ? '1' : '0'}:${width ?? ''}:${height}:${isCollapsedTarget && fanOpen ? '1' : '0'}:${isCollapsedTarget && effectiveFanLabel ? '1' : '0'}:${bubbleSig}`;
    if (signature === lastReportedSurfaceRef.current) return;
    lastReportedSurfaceRef.current = signature;
    void ipc
      .islandSetSurface({
        expanded,
        alert: showingAlert,
        tucked: isTucked,
        edgePeek: isEdgePeek,
        fanOpen: isCollapsedTarget ? fanOpen : undefined,
        fanLabel: isCollapsedTarget ? effectiveFanLabel : undefined,
        bubbleWidth: isCollapsedTarget ? bubbleSize?.w : undefined,
        bubbleHeight: isCollapsedTarget ? bubbleSize?.h : undefined,
        width,
        height: expanded || showingAlert ? height : undefined,
        focus: expanded,
      })
      .catch(() => undefined);
  }, [
    alertHeight,
    drawerSize,
    edgePeek,
    effectiveFanLabel,
    expanded,
    fanOpen,
    hasAlert,
    lastReportedSurfaceRef,
    measuredHeight,
    resizing,
    tucked,
    bubbleSize,
  ]);

  return {
    tucked: isTuckedSurface,
    tuckingOut: isTuckingOutSurface,
    emergingFromEdge: !expanded && !hasAlert && emergingFromEdge,
    edgePeek: !expanded && !hasAlert && !tucked && edgePeek,
    stage,
    bubbleRef,
    onFanLabelVisibleChange: setFanLabelOpen,
  };
}

import { useEffect, useRef, useState } from 'react';
import * as ipc from '@yino/ui-core/ipc';
import type { IslandRuntimeSyncState } from '@yino/ui-core/ipcPreferences';
import { isMediaDownloadActive } from '@yino/ui-core/components/conversation/mediaDownload';
import { useMeasuredIslandHeight } from './useIslandNotificationAlert';
import { shouldTuckAssistant } from './assistantTuckModel';
import type { IslandRecentNotice } from './IslandDrawer';

const MIN_MEASURED_HEIGHT = 288;
const MAX_MEASURED_HEIGHT = 560;
const MIN_ALERT_HEIGHT = 68;
const MAX_ALERT_HEIGHT = 132;
const MAIN_FOCUS_TUCK_DELAY_MS = 260;
const IDLE_TUCK_DELAY_MS = 3_500;
const HOVER_LEAVE_TUCK_DELAY_MS = 650;

/**
 * 头像悬浮球四态窗口尺寸与边缘探头自动隐藏状态机（收起 / 边缘探头 / 消息横幅 / 展开抽屉）。
 */
export function useCompanionSurfaceLayout(params: {
  drawerPinned?: boolean;
  autoSleep?: boolean;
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
}): { tucked: boolean; edgePeek: boolean } {
  const {
    drawerPinned,
    autoSleep = false,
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
  } = params;
  const expandedAtRef = useRef(0);
  const [tucked, setTucked] = useState(false);
  const [edgePeek, setEdgePeek] = useState(false);
  const wasHoveredRef = useRef(false);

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
    working: syncState.working,
    hasPendingQuestion: syncState.pendingQuestion !== null,
  });

  useEffect(() => {
    if (dragging) {
      setTucked(false);
      setEdgePeek(false);
      return undefined;
    }
    if (hovered) {
      if (tucked) {
        setTucked(false);
        setEdgePeek(true);
      }
      wasHoveredRef.current = true;
      return undefined;
    }
    if (!wantsTuck) {
      setTucked(false);
      setEdgePeek(false);
      wasHoveredRef.current = false;
      return undefined;
    }
    const delayMs = wasHoveredRef.current
      ? HOVER_LEAVE_TUCK_DELAY_MS
      : mainFocused
        ? MAIN_FOCUS_TUCK_DELAY_MS
        : IDLE_TUCK_DELAY_MS;
    const timer = window.setTimeout(() => {
      setTucked(true);
      setEdgePeek(false);
      wasHoveredRef.current = false;
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [dragging, hovered, mainFocused, tucked, wantsTuck]);

  const measuredHeight = useMeasuredIslandHeight(
    expanded,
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
      if (drawerPinned || Date.now() - expandedAtRef.current < 320) return;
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

  useEffect(() => {
    const showingAlert = !expanded && hasAlert;
    const isTucked = !expanded && !showingAlert && tucked;
    const isEdgePeek = !expanded && !showingAlert && !isTucked && edgePeek;
    if (expanded && measuredHeight === null) return;
    if (!expanded && hasAlert && alertHeight === null) return;
    const height = expanded ? (measuredHeight ?? 320) : hasAlert ? (alertHeight ?? 80) : 0;
    const signature = `${expanded ? '1' : '0'}:${showingAlert ? '1' : '0'}:${isTucked ? '1' : '0'}:${isEdgePeek ? '1' : '0'}:${height}`;
    if (signature === lastReportedSurfaceRef.current) return;
    lastReportedSurfaceRef.current = signature;
    void ipc
      .islandSetSurface({
        expanded,
        alert: showingAlert,
        tucked: isTucked,
        edgePeek: isEdgePeek,
        height: expanded || showingAlert ? height : undefined,
        focus: expanded,
      })
      .catch(() => undefined);
  }, [
    alertHeight,
    edgePeek,
    expanded,
    hasAlert,
    lastReportedSurfaceRef,
    measuredHeight,
    tucked,
  ]);

  return { tucked: !expanded && !hasAlert && tucked, edgePeek: !expanded && !hasAlert && !tucked && edgePeek };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import * as ipc from '@yino/ui-core/ipc';
import type { IslandResizeDirection } from '@yino/ui-core/types';

/**
 * 悬浮球抽屉原生八向缩放状态与收起态扇形悬停宽限计时。
 */
export function useIslandResize(
  expanded: boolean,
  hasAlert: boolean,
  setHovered: (value: boolean) => void,
) {
  const [resizing, setResizing] = useState(false);
  const leaveTimerRef = useRef<number | null>(null);

  const onBeginResize = useCallback((direction: IslandResizeDirection) => {
    setResizing(true);
    void ipc.islandBeginResize(direction).catch(() => setResizing(false));
  }, []);

  const onEndResize = useCallback(() => {
    setResizing(false);
    void ipc.islandEndResize().catch(() => undefined);
  }, []);

  const onMouseEnter = useCallback(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (!expanded && !hasAlert) setHovered(true);
  }, [expanded, hasAlert, setHovered]);

  const onMouseLeave = useCallback(() => {
    if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null;
      setHovered(false);
    }, 180);
  }, [setHovered]);

  useEffect(
    () => () => {
      if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current);
    },
    [],
  );

  return { resizing, onBeginResize, onEndResize, onMouseEnter, onMouseLeave };
}

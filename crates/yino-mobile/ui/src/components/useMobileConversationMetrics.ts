import { useEffect, useMemo, useRef, useState } from 'react';
import type { HeaderMetricsInput } from '@yino/ui-core/conversation/metrics';
import { sessionGenerationMetrics } from '@yino/ui-core/conversation/sessionGeneration';
import type { TurnState } from '@yino/ui-core/conversation/transcript';
import {
  resolveInspectorPlacement,
  type InspectorPlacement,
} from '../layout/inspectorPlacement';
import type { MobileConversationMeta } from './mobileConversationViewTypes';

export interface UseMobileConversationMetricsInput {
  inSessionDetail: boolean;
  writable: boolean;
  working: boolean;
  turns: TurnState[];
  modelLabel: string;
  firstModel: string;
  reasoningEffort: string | null;
  contextSnapshot: HeaderMetricsInput['contextSnapshot'];
  sessionCumulative: HeaderMetricsInput['sessionCumulative'];
  lspActiveCount: number;
  goalCount: number;
  goalRunningCount: number;
  subagentCount: number;
  subagentRunningCount: number;
  jobCount: number;
  jobRunningCount: number;
  onMetaChange?: (meta: MobileConversationMeta) => void;
}

/** 测量对话宿主宽度决定 Split Inspector 停靠方式，并汇总运行指标条与顶栏角标计数。 */
export function useMobileConversationMetrics({
  inSessionDetail,
  writable,
  working,
  turns,
  modelLabel,
  firstModel,
  reasoningEffort,
  contextSnapshot,
  sessionCumulative,
  lspActiveCount,
  goalCount,
  goalRunningCount,
  subagentCount,
  subagentRunningCount,
  jobCount,
  jobRunningCount,
  onMetaChange,
}: UseMobileConversationMetricsInput) {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const [inspectorPlacement, setInspectorPlacement] = useState<InspectorPlacement>('sheet');

  useEffect(() => {
    const node = stageHostRef.current;
    if (node === null || typeof ResizeObserver === 'undefined') return undefined;
    let lastWidth = -1;
    const applyWidth = (width: number): void => {
      // 隐藏态（display: none）测得宽度为 0，仅在宽度实际变化时更新避免高度变化触发多余布局。
      if (width <= 0 || Math.abs(width - lastWidth) < 1) return;
      lastWidth = width;
      setInspectorPlacement(resolveInspectorPlacement(width));
    };
    applyWidth(node.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      applyWidth(width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const sessionGeneration = useMemo(() => sessionGenerationMetrics(turns), [turns]);

  const headerMetrics = useMemo(
    () => ({
      working,
      animationTick: turns.length,
      model: modelLabel,
      reasoningEffort,
      inSession: inSessionDetail,
      contextSnapshot,
      sessionCumulative,
      firstTokenAvgMs: sessionGeneration.firstTokenAvgMs,
      generationTpsX10: sessionGeneration.generationTpsX10,
      lspActiveCount,
    }),
    [
      working,
      turns.length,
      sessionCumulative,
      lspActiveCount,
      modelLabel,
      reasoningEffort,
      inSessionDetail,
      contextSnapshot,
      sessionGeneration,
    ],
  );

  useEffect(() => {
    onMetaChange?.({
      modelLabel: modelLabel || firstModel,
      working,
      inSessionDetail,
      writable,
      goalCount,
      goalRunningCount,
      subagentCount,
      subagentRunningCount,
      jobCount,
      jobRunningCount,
    });
  }, [
    onMetaChange,
    modelLabel,
    firstModel,
    working,
    inSessionDetail,
    writable,
    goalCount,
    goalRunningCount,
    subagentCount,
    subagentRunningCount,
    jobCount,
    jobRunningCount,
  ]);

  return {
    stageHostRef,
    inspectorPlacement,
    headerMetrics,
  };
}

/** 轻点对话流空白处收起软键盘，跳过交互控件与非折叠文本选区。 */
export function dismissKeyboardOnBlankTap(event: { target: EventTarget | null }): void {
  const targetNode = event.target as HTMLElement | null;
  if (targetNode?.closest('button, a, input, textarea, select, pre, code') !== null) return;
  const sel = window.getSelection();
  if (sel !== null && !sel.isCollapsed) return;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    active.blur();
  }
}

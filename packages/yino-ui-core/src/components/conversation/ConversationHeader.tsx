import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  headerClusters,
  type HeaderMetricsInput,
  type HeaderSegment,
  type HeaderSegmentTone,
} from '../../conversation/metrics';
import {
  computeHeaderMetricsLayout,
  createCanvasSegmentMeasurer,
} from '../../conversation/headerMetricsLayout';
import { contextUsedRatio, type ContextSnapshotReading } from '../../conversation/contextSnapshot';
import { contextUsageModel } from '../../conversation/contextUsage';
import type { PresentationMode } from '../../types';
import {
  ChecklistIcon,
  ClockIcon,
  GaugeIcon,
  DatabaseIcon,
  RingIcon,
  ToolIcon,
} from '../../icons';
import { ContextUsagePopover } from './ContextUsagePopover';
import { HeaderMetricsOverflow } from './HeaderMetricsOverflow';
import { SessionUsagePopover } from './SessionUsagePopover';

/*
 * 主区域顶部指标条（40px）。
 *
 * 桌面端不再在顶栏重复渲染会话标题与工作区标签（已由侧栏与窗口标题承载），
 * 横向空间完整留给会变的读数与窗口拖拽区。空间不足时按优先级把次要段收进 `+N`
 * 溢出按钮，绝不从汉字中间硬裁，也不静默丢弃。
 */

/** 段色调到文本色的映射；文字一律取墨水档。 */
const TONE_CLASS: Record<HeaderSegmentTone, string> = {
  default: 'text-text-secondary',
  warning: 'text-gold-ink',
  critical: 'text-danger',
};

/** 上下文占用百分比；窗口未知时返回 null（环形图标因此不画进度）。 */
function contextPercentValue(reading: ContextSnapshotReading | null): number | null {
  const ratio = contextUsedRatio(reading);
  return ratio === null ? null : Math.floor(ratio * 100);
}

/** 指标图标：线性图形，14px。 */
function metricIcon(segment: HeaderSegment, contextPercent: number | null): React.ReactNode {
  const size = 14;
  switch (segment.icon) {
    case 'ring':
      return <RingIcon size={size} className="shrink-0" ratio={(contextPercent ?? 0) / 100} />;
    case 'database':
      return <DatabaseIcon size={size} className="shrink-0" />;
    case 'clock':
      return <ClockIcon size={size} className="shrink-0" />;
    case 'gauge':
      return <GaugeIcon size={size} className="shrink-0" />;
    case 'lsp':
      return <ToolIcon size={size} className="shrink-0" />;
    default:
      return null;
  }
}

export interface ConversationHeaderProps extends HeaderMetricsInput {
  /** 指标条右侧的操作区。 */
  trailing?: React.ReactNode;
  /** 当前会话是否存在待答复提问。 */
  hasPendingQuestion?: boolean;
  /** 是否需要避让右上角窗口控制区（右侧栏收起时为 true，展开后由右侧栏顶条避让）。 */
  avoidWindowControls?: boolean;
  /** 界面使用模式：日常办公隐藏常规遥测读数，仅在高上下文告警 (>=80%) 时保留提醒。 */
  presentationMode?: PresentationMode;
  /** 当前会话标题；仅在日常办公模式下于桌面顶栏左侧展示。 */
  sessionTitle?: string | null;
}

const EMPTY_CLUSTERS: ReturnType<typeof headerClusters> = [];

export const ConversationHeader: React.FC<ConversationHeaderProps> = ({
  trailing,
  hasPendingQuestion = false,
  avoidWindowControls = true,
  presentationMode = 'engineering',
  sessionTitle = null,
  ...metrics
}) => {
  const everydayTitle =
    presentationMode === 'everyday' && sessionTitle != null && sessionTitle.trim().length > 0
      ? sessionTitle.trim()
      : null;
  const ratio = contextUsedRatio(metrics.contextSnapshot);
  const clusters = useMemo(() => {
    if (presentationMode === 'everyday') {
      if (ratio === null || ratio < 0.8) return EMPTY_CLUSTERS;
      return headerClusters(metrics)
        .map((cluster) => ({
          ...cluster,
          segments: cluster.segments.filter((segment) => segment.kind === 'context'),
        }))
        .filter((cluster) => cluster.segments.length > 0);
    }
    return headerClusters(metrics);
  }, [presentationMode, ratio, metrics.contextSnapshot, metrics.sessionCumulative, metrics.model, metrics.reasoningEffort, metrics.inSession, metrics.firstTokenAvgMs, metrics.generationTpsX10, metrics.lspActiveCount]);
  const allSegments = useMemo(
    () => clusters.flatMap((cluster) => cluster.segments),
    [clusters],
  );
  const contextUsage = contextUsageModel(metrics.contextSnapshot);
  const sessionCumulative = metrics.sessionCumulative ?? null;
  const contextPercent = contextPercentValue(metrics.contextSnapshot);

  const trackRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const measureSegment = useMemo(() => createCanvasSegmentMeasurer(), []);

  useLayoutEffect(() => {
    const node = trackRef.current;
    if (node === null) return undefined;
    const sync = () => {
      const next = Math.floor(node.clientWidth);
      setTrackWidth((prev) => (prev === next ? prev : next));
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // 为标题、待答复标签与右侧留白拖拽热区预留最小空间。
  const reservedWidth =
    (everydayTitle !== null ? 180 : 0) + (hasPendingQuestion ? 76 : 0) + 16;
  const availableWidth = trackWidth > 0 ? Math.max(0, trackWidth - reservedWidth) : 0;

  const layout = useMemo(
    () => computeHeaderMetricsLayout(clusters, availableWidth, { measureSegment }),
    [clusters, availableWidth, measureSegment],
  );

  return (
    <header
      data-tauri-drag-region
      style={
        avoidWindowControls
          ? { paddingRight: 'calc(16px + var(--window-controls-inset, 0px))' }
          : undefined
      }
      className="shrink-0 h-10 pl-4 pr-4 flex items-center gap-3 hairline-b border-border-hairline bg-canvas"
    >
      <div
        ref={trackRef}
        data-tauri-drag-region
        className="flex-1 min-w-0 flex items-center gap-2.5 overflow-hidden whitespace-nowrap"
      >
        {everydayTitle !== null && (
          <h1
            data-tauri-drag-region
            data-everyday-session-title=""
            title={everydayTitle}
            className="min-w-0 truncate text-body leading-5 font-medium tracking-[-0.01em] text-text-primary select-none"
          >
            {everydayTitle}
          </h1>
        )}
        {hasPendingQuestion && (
          <span
            className="shrink-0 inline-flex items-center gap-1 rounded-xs px-1.5 py-0.5 bg-gold-soft text-xs text-gold-ink confirm-pop"
            title="当前会话存在待答复提问"
          >
            <ChecklistIcon size={14} className="shrink-0" aria-hidden="true" />
            待答复
          </span>
        )}
        {layout.visibleClusters.map((cluster, position) => (
          <div
            key={cluster.kind}
            data-header-cluster={cluster.kind}
            className="shrink-0 flex items-center gap-2.5"
          >
            {position > 0 && (
              <span aria-hidden="true" className="shrink-0 text-text-tertiary">
                ·
              </span>
            )}
            {cluster.segments.map((segment) => {
              const withContextCard = segment.kind === 'context' && contextUsage !== null;
              const withUsageCard = segment.kind === 'sessionTokens' && sessionCumulative !== null;

              const reading = (
                <span
                  className={`min-w-0 shrink-0 inline-flex items-center gap-1 text-row tabular-nums select-text ${TONE_CLASS[segment.tone]}`}
                  title={
                    withContextCard || withUsageCard
                      ? undefined
                      : (segment.title ?? segment.text)
                  }
                >
                  {metricIcon(segment, contextPercent)}
                  <span className="truncate">{segment.text}</span>
                </span>
              );
              if (withContextCard) {
                return (
                  <ContextUsagePopover key={segment.kind} model={contextUsage}>
                    {reading}
                  </ContextUsagePopover>
                );
              }
              if (withUsageCard) {
                return (
                  <SessionUsagePopover key={segment.kind} cumulative={sessionCumulative}>
                    {reading}
                  </SessionUsagePopover>
                );
              }
              return <React.Fragment key={segment.kind}>{reading}</React.Fragment>;
            })}
          </div>
        ))}
        <HeaderMetricsOverflow
          allSegments={allSegments}
          hiddenSegments={layout.hiddenSegments}
          overflowTone={layout.overflowTone}
          renderIcon={(segment) => metricIcon(segment, contextPercent)}
          contextUsage={contextUsage}
          sessionCumulative={sessionCumulative}
        />
        <span data-tauri-drag-region className="flex-1 min-w-[16px] self-stretch" />
      </div>
      {trailing !== undefined && <div className="shrink-0 flex items-center gap-0.5">{trailing}</div>}
    </header>
  );
};

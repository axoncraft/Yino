import type {
  HeaderCluster,
  HeaderClusterKind,
  HeaderSegment,
  HeaderSegmentKind,
  HeaderSegmentTone,
} from './metrics';

/*
 * 顶部指标条自适应布局：按宽度与优先级计算「直显段 + 溢出 +N」。
 *
 * 原则：
 * 1. 全放得下时走快路径，零重排、零改序；
 * 2. 放不下时按优先级逐段保留核心读数（上下文、累计、耗时优先，辅助簇先退场），
 *    不再从汉字中间硬裁，也不静默丢弃；
 * 3. 可见簇仍严格保持原始簇序与段序，不因宽度变化跳动顺序。
 */

export const SEGMENT_DISPLAY_PRIORITY: readonly HeaderSegmentKind[] = [
  'context',
  'sessionTokens',
  'elapsed',
  'cacheHit',
  'remaining',
  'generationRate',
  'firstToken',
  'lsp',
  'reasoning',
];

const PRIORITY_INDEX: Record<HeaderSegmentKind, number> = SEGMENT_DISPLAY_PRIORITY.reduce(
  (acc, kind, index) => {
    acc[kind] = index;
    return acc;
  },
  {} as Record<HeaderSegmentKind, number>,
);

export interface HeaderMetricsLayoutOptions {
  /** 单段像素宽度测量函数；单测与 SSR 可传入估算函数。 */
  measureSegment: (segment: HeaderSegment) => number;
  /** 同一簇内相邻段与簇圆点之间的水平间距。 */
  gapPx?: number;
  /** 簇分隔圆点 `·` 的占宽（不含两侧 gap）。 */
  dotWidthPx?: number;
  /** 溢出触发按钮 `+N` 的预留宽度。 */
  triggerWidthPx?: number;
}

export interface HeaderMetricsLayoutResult {
  visibleClusters: HeaderCluster[];
  hiddenSegments: HeaderSegment[];
  overflowTone: HeaderSegmentTone;
}

/** 无 Canvas 环境下的稳健字符宽度估算（CJK 取 13px，ASCII 取 7.8px）。 */
export function estimateSegmentWidth(segment: HeaderSegment): number {
  let width = segment.icon !== undefined ? 18 : 0;
  for (let i = 0; i < segment.text.length; i += 1) {
    const code = segment.text.charCodeAt(i);
    width += code > 127 ? 13 : 7.8;
  }
  return Math.ceil(width + 4);
}

/** 测量一组簇按原样水平排布所需的总宽度。 */
function measureClustersWidth(
  clusters: readonly HeaderCluster[],
  measureSegment: (segment: HeaderSegment) => number,
  gapPx: number,
  dotWidthPx: number,
): number {
  let total = 0;
  let count = 0;
  for (const cluster of clusters) {
    if (cluster.segments.length === 0) continue;
    if (count > 0) {
      // 簇与簇之间：前 gap + 圆点 + 后 gap
      total += gapPx + dotWidthPx + gapPx;
    }
    cluster.segments.forEach((segment, index) => {
      if (index > 0) total += gapPx;
      total += measureSegment(segment);
    });
    count += 1;
  }
  return total;
}

function higherTone(current: HeaderSegmentTone, candidate: HeaderSegmentTone): HeaderSegmentTone {
  if (current === 'critical' || candidate === 'critical') return 'critical';
  if (current === 'warning' || candidate === 'warning') return 'warning';
  return 'default';
}

function buildVisibleClusters(
  clusters: readonly HeaderCluster[],
  keep: ReadonlySet<HeaderSegmentKind>,
): HeaderCluster[] {
  const result: HeaderCluster[] = [];
  for (const cluster of clusters) {
    const segments = cluster.segments.filter((segment) => keep.has(segment.kind));
    if (segments.length > 0) {
      result.push({ kind: cluster.kind as HeaderClusterKind, segments });
    }
  }
  return result;
}

/**
 * 计算顶栏指标条在给定可用宽度下的直显簇与溢出清单。
 */
export function computeHeaderMetricsLayout(
  clusters: readonly HeaderCluster[],
  availableWidth: number,
  options: HeaderMetricsLayoutOptions,
): HeaderMetricsLayoutResult {
  const nonEmpty = clusters.filter((cluster) => cluster.segments.length > 0);
  if (nonEmpty.length === 0) {
    return { visibleClusters: [], hiddenSegments: [], overflowTone: 'default' };
  }

  const gapPx = options.gapPx ?? 10;
  const dotWidthPx = options.dotWidthPx ?? 10;
  const triggerWidthPx = options.triggerWidthPx ?? 46;

  // 尚未量测宽度或全部放得下时直接走快路径。
  if (availableWidth <= 0) {
    return { visibleClusters: [...nonEmpty], hiddenSegments: [], overflowTone: 'default' };
  }
  const fullWidth = measureClustersWidth(nonEmpty, options.measureSegment, gapPx, dotWidthPx);
  if (fullWidth <= availableWidth) {
    return { visibleClusters: [...nonEmpty], hiddenSegments: [], overflowTone: 'default' };
  }

  const budget = Math.max(0, availableWidth - triggerWidthPx - gapPx);
  const allSegments = nonEmpty.flatMap((cluster) => cluster.segments);
  const prioritized = [...allSegments].sort(
    (left, right) =>
      (PRIORITY_INDEX[left.kind] ?? 999) - (PRIORITY_INDEX[right.kind] ?? 999),
  );

  const keep = new Set<HeaderSegmentKind>();
  for (const segment of prioritized) {
    keep.add(segment.kind);
    const trialClusters = buildVisibleClusters(nonEmpty, keep);
    const trialWidth = measureClustersWidth(trialClusters, options.measureSegment, gapPx, dotWidthPx);
    if (trialWidth > budget) {
      keep.delete(segment.kind);
    }
  }

  const visibleClusters = buildVisibleClusters(nonEmpty, keep);
  const hiddenSegments = allSegments.filter((segment) => !keep.has(segment.kind));
  let overflowTone: HeaderSegmentTone = 'default';
  for (const segment of hiddenSegments) {
    overflowTone = higherTone(overflowTone, segment.tone);
  }
  return { visibleClusters, hiddenSegments, overflowTone };
}

/** 浏览器端离屏 Canvas 宽度测量器（带容量上限缓存，零 DOM 重排）。 */
export function createCanvasSegmentMeasurer(): (segment: HeaderSegment) => number {
  const cache = new Map<string, number>();
  let ctx: CanvasRenderingContext2D | null | undefined;
  let fontResolved = false;

  const ensureContext = (): CanvasRenderingContext2D | null => {
    if (ctx !== undefined) return ctx;
    if (typeof document === 'undefined') {
      ctx = null;
      return null;
    }
    const canvas = document.createElement('canvas');
    ctx = canvas.getContext('2d');
    return ctx;
  };

  return (segment: HeaderSegment): number => {
    const key = `${segment.icon ?? ''}:${segment.text}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;

    const context = ensureContext();
    let width: number;
    if (context === null) {
      width = estimateSegmentWidth(segment);
    } else {
      if (!fontResolved && typeof window !== 'undefined') {
        const family = window.getComputedStyle(document.body).fontFamily || 'sans-serif';
        context.font = `400 13px ${family}`;
        fontResolved = true;
      }
      const iconWidth = segment.icon !== undefined ? 18 : 0;
      width = Math.ceil(context.measureText(segment.text).width + iconWidth + 4);
    }

    if (cache.size >= 256) cache.clear();
    cache.set(key, width);
    return width;
  };
}

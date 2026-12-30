import React from 'react';
import type { HeaderSegment, HeaderSegmentTone } from '../../conversation/metrics';
import type { ContextUsageModel } from '../../conversation/contextUsage';
import type { SessionCumulative } from '../../conversation/sessionUsage';
import { ChevronDownIcon } from '../../icons';
import { Dropdown } from '../ui/overlays';
import { MetricUsageCard } from './MetricUsageCard';
import { contextUsageCardProps } from './ContextUsagePopover';
import { sessionUsageCardProps } from './SessionUsagePopover';

const TRIGGER_TONE: Record<HeaderSegmentTone, string> = {
  default: 'bg-surface-sunken/80 text-text-secondary hover:bg-hover hover:text-text-primary',
  warning: 'bg-gold-soft text-gold-ink font-medium hover:bg-gold-soft/80',
  critical: 'bg-danger-soft text-danger font-medium hover:bg-danger-soft/80',
};

const TEXT_TONE: Record<HeaderSegmentTone, string> = {
  default: 'text-text-secondary',
  warning: 'text-gold-ink',
  critical: 'text-danger',
};

export interface HeaderMetricsOverflowProps {
  /** 全部当前指标（用于在浮层里给完整视图）。 */
  allSegments: readonly HeaderSegment[];
  /** 因宽度不足收起的指标段。 */
  hiddenSegments: readonly HeaderSegment[];
  /** 隐藏段中的最高告警色调。 */
  overflowTone: HeaderSegmentTone;
  /** 指标图标渲染器。 */
  renderIcon: (segment: HeaderSegment) => React.ReactNode;
  /** 可选的上下文构成明细。 */
  contextUsage: ContextUsageModel | null;
  /** 可选的会话累计用量明细。 */
  sessionCumulative: SessionCumulative | null;
}

/**
 * 顶栏指标溢出按钮 `+N` 及统一指标详情浮层。
 *
 * 复用 `MetricUsageCard` 的用量与上下文卡片数据，避免重复拼接第二份构成明细。
 */
export const HeaderMetricsOverflow: React.FC<HeaderMetricsOverflowProps> = ({
  allSegments,
  hiddenSegments,
  overflowTone,
  renderIcon,
  contextUsage,
  sessionCumulative,
}) => {
  if (hiddenSegments.length === 0) return null;

  const hiddenKinds = new Set(hiddenSegments.map((segment) => segment.kind));
  const previewTitle = hiddenSegments.map((segment) => segment.text).join(' · ');
  const showUsageCard = sessionCumulative !== null && hiddenKinds.has('sessionTokens');
  const showContextCard = contextUsage !== null && hiddenKinds.has('context');

  return (
    <Dropdown
      align="start"
      panelRole="dialog"
      menuClassName="w-[316px] max-w-[min(344px,100vw-24px)] p-3.5 flex flex-col gap-3"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={`展开其余 ${hiddenSegments.length} 项会话指标`}
          title={previewTitle}
          className={`shrink-0 h-6 px-1.5 inline-flex items-center gap-0.5 rounded-sm text-meta tabular-nums transition-colors duration-100 ${TRIGGER_TONE[overflowTone]}`}
        >
          <span>+{hiddenSegments.length}</span>
          <ChevronDownIcon
            size={11}
            className={`shrink-0 transition-transform duration-150 ease-out ${open ? 'rotate-180' : ''}`}
          />
        </button>
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-body font-medium text-text-primary">会话指标</span>
        <span className="text-meta text-text-tertiary tabular-nums">
          {allSegments.length} 项
        </span>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-2 select-text">
        {allSegments.map((segment) => (
          <div
            key={segment.kind}
            className={`min-w-0 inline-flex items-center gap-1.5 text-row tabular-nums ${TEXT_TONE[segment.tone]}`}
            title={segment.title ?? segment.text}
          >
            {renderIcon(segment)}
            <span className="truncate">{segment.text}</span>
          </div>
        ))}
      </div>

      {showUsageCard && (
        <>
          <div className="h-px bg-border-hairline" />
          <div className="flex flex-col gap-2.5 select-text">
            <MetricUsageCard {...sessionUsageCardProps(sessionCumulative)} />
          </div>
        </>
      )}

      {showContextCard && (
        <>
          <div className="h-px bg-border-hairline" />
          <div className="flex flex-col gap-2.5 select-text">
            <MetricUsageCard {...contextUsageCardProps(contextUsage)} />
          </div>
        </>
      )}
    </Dropdown>
  );
};

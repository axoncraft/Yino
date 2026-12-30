import React from 'react';
import { SpinnerIcon } from '@yino/ui-core/icons';
import { WorkingMeter } from '@yino/ui-core/components/ui/WorkingMeter';
import type { AssistantBubbleState } from './islandModel';

const FOCUS_RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus';

export interface AssistantStatusBubbleProps {
  bubble: AssistantBubbleState;
  fanSide: 'left' | 'right';
  fanOpen: boolean;
  active: boolean;
  bubbleRef?: React.RefObject<HTMLDivElement | null>;
  onActivate: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}

function borderClassForTone(tone: AssistantBubbleState['tone']): string {
  if (tone === 'attention') return 'border-gold/55';
  if (tone === 'notice-err') return 'border-danger/45';
  return 'border-island-border';
}

function titleClassForTone(tone: AssistantBubbleState['tone']): string {
  if (tone === 'attention') return 'text-gold-ink';
  if (tone === 'notice-err') return 'text-danger';
  return 'text-text-primary';
}

/**
 * 悬浮球头顶状态轻气泡：
 * - 外框常驻不随阶段切换卸载，内文按 semantic key 轻量淡入过渡（仅 transform + opacity）；
 * - 单行阶段胶囊约 28px 高，双行工具/待确认/后台小卡不超过 46px 高，零窗口缩放抖动；
 * - 扇形菜单展开或停用时自动淡出并暂停所有指示器动画。
 */
export const AssistantStatusBubble: React.FC<AssistantStatusBubbleProps> = React.memo(
  ({ bubble, fanSide, fanOpen, active, bubbleRef, onActivate, onKeyDown }) => {
    const animateLive = active && !fanOpen;
    const isNotice = bubble.tone === 'notice-ok' || bubble.tone === 'notice-err';
    const borderClass = borderClassForTone(bubble.tone);

    const renderIndicator = (): React.ReactNode => {
      if (bubble.indicator === 'spinner') {
        return animateLive ? (
          <SpinnerIcon
            size={12}
            className={`state-spinner shrink-0 ${
              bubble.tone === 'attention' ? 'text-gold-ink' : 'text-text-link'
            }`}
          />
        ) : (
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-text-link" />
        );
      }
      if (bubble.indicator === 'wave') {
        return animateLive ? (
          <WorkingMeter className={bubble.tone === 'replying' ? 'text-ok-ink' : 'text-text-link'} />
        ) : (
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" />
        );
      }
      const dotColor =
        bubble.indicator === 'dot-ok'
          ? 'bg-ok'
          : bubble.indicator === 'dot-attention'
            ? 'bg-gold'
            : bubble.indicator === 'dot-danger'
              ? 'bg-danger'
              : bubble.indicator === 'dot-offline'
                ? 'bg-state-idle'
                : 'bg-text-link';
      return <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />;
    };

    return (
      <div
        ref={bubbleRef}
        aria-hidden={fanOpen}
        className={`absolute bottom-[calc(100%+10px)] ${
          fanSide === 'left' ? 'right-0 items-end' : 'left-0 items-start'
        } z-20 flex w-max flex-col transition-[opacity,transform] duration-150 ease-[var(--ease-spring-smooth)] ${
          fanOpen
            ? 'opacity-0 scale-95 translate-y-1 pointer-events-none'
            : 'opacity-100 scale-100 translate-y-0 pointer-events-auto'
        }`}
      >
        <div
          role="button"
          tabIndex={fanOpen ? -1 : 0}
          onClick={onActivate}
          onKeyDown={onKeyDown}
          className={`island-panel-in relative overflow-hidden w-max max-w-[192px] rounded-[12px] bg-island-panel hairline ${borderClass} shadow-island px-2.5 py-1.5 cursor-pointer ${FOCUS_RING}`}
        >
          <div key={bubble.key} className="island-bubble-copy-in flex min-w-0 flex-col gap-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              {renderIndicator()}
              <span
                className={`min-w-0 text-meta font-medium leading-[16px] ${titleClassForTone(bubble.tone)} ${
                  isNotice && bubble.detail === null
                    ? 'line-clamp-2 break-words [overflow-wrap:anywhere]'
                    : 'truncate whitespace-nowrap'
                }`}
              >
                {bubble.title}
              </span>
              {bubble.badge !== null && (
                <span className="shrink-0 rounded-full bg-surface-sunken px-1.5 text-micro font-medium tabular-nums text-text-secondary leading-[15px]">
                  {bubble.badge}
                </span>
              )}
            </div>
            {bubble.detail !== null && (
              <span className="truncate pl-[18px] text-micro text-text-secondary leading-[14px]">
                {bubble.detail}
              </span>
            )}
          </div>
          {bubble.live && animateLive && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] working-sweep opacity-80"
            />
          )}
        </div>
        <span
          aria-hidden="true"
          className={`w-2 h-2 -mt-[4.5px] ${
            fanSide === 'left' ? 'mr-[20px]' : 'ml-[20px]'
          } rotate-45 bg-island-panel border-r border-b ${borderClass}`}
        />
      </div>
    );
  },
  (prev, next) =>
    prev.fanSide === next.fanSide &&
    prev.fanOpen === next.fanOpen &&
    prev.active === next.active &&
    prev.bubble.key === next.bubble.key &&
    prev.bubble.title === next.bubble.title &&
    prev.bubble.detail === next.bubble.detail &&
    prev.bubble.badge === next.bubble.badge &&
    prev.bubble.tone === next.bubble.tone &&
    prev.bubble.indicator === next.bubble.indicator &&
    prev.bubble.live === next.bubble.live,
);
AssistantStatusBubble.displayName = 'AssistantStatusBubble';

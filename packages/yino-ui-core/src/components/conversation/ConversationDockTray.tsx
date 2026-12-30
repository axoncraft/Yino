import React from 'react';
import {
  ChecklistIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CodeIcon,
  MoreIcon,
} from '../../icons';
import type { NotificationCell, PlanProjection } from '../../conversation/transcript';
import {
  resolveDockCellsPlan,
  type DockCellKey,
  type DockDiffSource,
} from '../../conversation/dockCells';
import { registerUiBackHandler } from '../ui/backRegistry';
import { StateDot } from '../ui/surfaces';
import { ChangedFilesCard, ChangedFilesList } from './ChangedFilesCard';
import { NotificationDock, NotificationRowsList } from './NotificationDock';
import { NOTIFICATION_STATUS_META, notificationIcon } from './notificationVisual';
import { PlanStepsList } from './PlanCard';
import { PlanDock } from './PlanDock';

export interface ConversationDockTrayProps {
  sessionKey: string | null;
  plan: PlanProjection | null;
  diff: DockDiffSource | null;
  notifications: NotificationCell[];
  onOpenDiff?: (turnId: string, turnNumber: number, fileIndex: number) => void;
  variant?: 'desktop' | 'mobile';
}

function entryIcon(key: DockCellKey, notifications: readonly NotificationCell[]): React.ReactNode {
  if (key === 'plan') return <ChecklistIcon size={14} className="shrink-0" />;
  if (key === 'diff') return <CodeIcon size={14} className="shrink-0" />;
  const latest = notifications[notifications.length - 1];
  if (latest === undefined) return <MoreIcon size={14} className="shrink-0" />;
  const meta = NOTIFICATION_STATUS_META[latest.status] ?? NOTIFICATION_STATUS_META.info;
  return notificationIcon(latest.icon, meta.icon);
}

/**
 * 输入坞上方三类单元格（计划 / 改动 / 通知）的统一收敛容器。
 *
 * - 0 类：隐藏；
 * - 1 类：保持原位单卡直显；
 * - >= 2 类：收敛为单行入口，点击向上展开两级浮层（零正文布局抖动）。
 */
export const ConversationDockTray: React.FC<ConversationDockTrayProps> = React.memo(
  ({ sessionKey, plan, diff, notifications, onOpenDiff, variant = 'desktop' }) => {
    const [open, setOpen] = React.useState(false);
    const [activeView, setActiveView] = React.useState<DockCellKey | null>(null);
    const containerRef = React.useRef<HTMLDivElement | null>(null);

    const cellsPlan = React.useMemo(
      () => resolveDockCellsPlan({ plan, diff, notifications }),
      [plan, diff, notifications],
    );

    React.useEffect(() => {
      setOpen(false);
      setActiveView(null);
    }, [sessionKey]);

    React.useEffect(() => {
      if (cellsPlan.mode !== 'grouped') {
        setOpen(false);
        setActiveView(null);
        return;
      }
      if (activeView !== null && !cellsPlan.entries.some((entry) => entry.key === activeView)) {
        setActiveView(null);
      }
    }, [cellsPlan, activeView]);

    React.useEffect(() => {
      if (!open) return undefined;
      const onPointerDown = (event: PointerEvent): void => {
        const node = containerRef.current;
        if (node !== null && event.target instanceof Node && node.contains(event.target)) return;
        setOpen(false);
        setActiveView(null);
      };
      const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          setActiveView(null);
          return;
        }
        if (activeView !== null && (event.key === 'ArrowLeft' || event.key === 'Backspace')) {
          const target = event.target as HTMLElement | null;
          if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          setActiveView(null);
        }
      };
      const offBack = registerUiBackHandler(() => {
        if (activeView !== null) {
          setActiveView(null);
          return true;
        }
        setOpen(false);
        return true;
      });
      document.addEventListener('pointerdown', onPointerDown, true);
      document.addEventListener('keydown', onKeyDown);
      return () => {
        offBack();
        document.removeEventListener('pointerdown', onPointerDown, true);
        document.removeEventListener('keydown', onKeyDown);
      };
    }, [open, activeView]);

    const outerPadding = variant === 'mobile' ? 'px-2.5 pt-1.5' : 'px-4 pt-2';

    if (cellsPlan.mode === 'none') return null;

    if (cellsPlan.mode === 'single') {
      if (cellsPlan.singleKey === 'plan') {
        return <PlanDock key={sessionKey} plan={plan} variant={variant} />;
      }
      if (cellsPlan.singleKey === 'notify') {
        return <NotificationDock notifications={notifications} variant={variant} />;
      }
      if (cellsPlan.singleKey === 'diff' && diff !== null) {
        return (
          <section
            aria-label="改动"
            data-testid="diff-dock"
            className={`popover-up-in shrink-0 flex justify-center ${outerPadding}`}
          >
            <div className="w-full max-w-chat">
              <ChangedFilesCard
                files={diff.files}
                onOpen={(index) => onOpenDiff?.(diff.turnId, diff.turnNumber, index)}
              />
            </div>
          </section>
        );
      }
      return null;
    }

    const activeSummary =
      activeView === null
        ? null
        : (cellsPlan.entries.find((entry) => entry.key === activeView) ?? null);

    return (
      <section
        aria-label="会话动态"
        data-testid="dock-cells-tray"
        className={`popover-up-in shrink-0 flex justify-center ${outerPadding}`}
      >
        <div ref={containerRef} className="relative w-full max-w-chat">
          <div className="w-full rounded-md hairline border-border shadow-card bg-surface px-1.5 py-0.5">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-label={`会话动态：${cellsPlan.summaryText}`}
              onClick={() => {
                setOpen((prev) => {
                  const next = !prev;
                  if (!next) setActiveView(null);
                  return next;
                });
              }}
              className="yino-hit-y relative group w-full h-7 flex items-center gap-1.5 rounded-sm pl-1 pr-1 text-left cursor-pointer transition-colors duration-100"
            >
              {cellsPlan.totalRunningCount > 0 ? (
                <StateDot state="ongoing" />
              ) : (
                <MoreIcon size={14} className="shrink-0 text-text-tertiary group-hover:text-text-primary" />
              )}
              <span className="min-w-0 flex-1 truncate text-row text-text-prose">
                {cellsPlan.summaryText}
              </span>
              {cellsPlan.totalRunningCount > 0 && (
                <span className="shrink-0 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] leading-4 text-center font-medium tabular-nums">
                  {cellsPlan.totalRunningCount > 99 ? '99+' : cellsPlan.totalRunningCount}
                </span>
              )}
              <span className="shrink-0 text-meta tabular-nums text-text-tertiary">
                {cellsPlan.entries.length} 项
              </span>
              <ChevronDownIcon
                size={12}
                className={`shrink-0 text-text-tertiary transition-transform duration-150 ${
                  open ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>

          {open && (
            <div
              role="menu"
              style={{ contain: 'layout paint style' }}
              className="popover-up-in absolute bottom-[calc(100%+6px)] inset-x-0 z-30 rounded-xl hairline border-border bg-surface shadow-panel p-1.5"
            >
              {activeView === null ? (
                <div className="flex flex-col gap-0.5">
                  {cellsPlan.entries.map((entry) => (
                    <button
                      key={entry.key}
                      type="button"
                      role="menuitem"
                      onClick={() => setActiveView(entry.key)}
                      className={`w-full px-2.5 inline-flex items-center gap-2 rounded-md text-left text-row text-text-primary transition-colors duration-100 hover:bg-hover ${
                        variant === 'mobile' ? 'min-h-[44px]' : 'h-9'
                      }`}
                    >
                      <span className="shrink-0 text-text-secondary">
                        {entryIcon(entry.key, notifications)}
                      </span>
                      <span className="shrink-0 font-medium">{entry.label}</span>
                      <span className="min-w-0 flex-1 truncate text-right text-meta tabular-nums text-text-tertiary">
                        {entry.meta}
                      </span>
                      <ChevronRightIcon size={14} className="shrink-0 text-text-tertiary" />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col">
                  <div className="flex items-center gap-1 px-1 pb-1.5 mb-1 hairline-b border-border-hairline">
                    <button
                      type="button"
                      onClick={() => setActiveView(null)}
                      className={`yino-touch-target inline-flex items-center gap-0.5 rounded-sm px-1.5 text-meta text-text-secondary transition-colors duration-100 hover:bg-hover hover:text-text-primary ${
                        variant === 'mobile' ? 'min-h-[36px]' : 'h-7'
                      }`}
                    >
                      <ChevronLeftIcon size={13} />
                      <span>返回</span>
                    </button>
                    <span className="min-w-0 flex-1 flex items-center gap-1.5 px-1 text-row font-medium text-text-primary">
                      <span className="shrink-0 text-text-secondary">
                        {entryIcon(activeView, notifications)}
                      </span>
                      <span className="truncate">{activeSummary?.label ?? ''}</span>
                      {activeSummary !== null && (
                        <span className="shrink-0 text-meta tabular-nums text-text-tertiary">
                          {activeSummary.meta}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      aria-label="收起会话动态"
                      onClick={() => {
                        setOpen(false);
                        setActiveView(null);
                      }}
                      className={`yino-touch-target inline-flex items-center justify-center rounded-sm text-text-tertiary transition-colors duration-100 hover:bg-hover hover:text-text-primary ${
                        variant === 'mobile' ? 'h-9 w-9' : 'h-7 w-7'
                      }`}
                    >
                      <CloseIcon size={13} />
                    </button>
                  </div>

                  <div className="max-h-[min(260px,42vh)] overflow-y-auto overscroll-contain px-1.5 py-0.5">
                    {activeView === 'plan' && plan !== null && (
                      <PlanStepsList steps={plan.steps} className="py-1" />
                    )}
                    {activeView === 'diff' && diff !== null && (
                      <ChangedFilesList
                        files={diff.files}
                        onOpen={(index) => {
                          setOpen(false);
                          setActiveView(null);
                          onOpenDiff?.(diff.turnId, diff.turnNumber, index);
                        }}
                      />
                    )}
                    {activeView === 'notify' && (
                      <NotificationRowsList notifications={notifications} variant={variant} />
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    );
  },
);
ConversationDockTray.displayName = 'ConversationDockTray';

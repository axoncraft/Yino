import React from 'react';
import * as ipc from '../../ipc';
import {
  AgentIcon,
  ChecklistIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MoreIcon,
  PanelRightIcon,
  TerminalIcon,
} from '../../icons';
import { useSessionPresentationMode } from '../../presentationMode';
import type { PresentationMode } from '../../types';
import { SegmentedControl } from '../ui/controls';
import {
  entryAriaLabel,
  formatEntryBadgeCount,
  moreAriaLabel,
  resolveTopBarSessionEntries,
  type SessionEntryKey,
} from '../../conversation/sessionEntries';
import { isRunningGoal } from '../../conversation/runtimeFacts';
import type { JobRow, SubagentRow } from '../../conversation/transcript';
import type { GoalCardView } from '../../goalTypes';
import { Dropdown } from '../ui/overlays';
import { GoalLine } from './GoalActions';
import { JobLine, SectionHeader } from './JobPanel';
import { SubagentLine } from './RuntimeActions';
import { useJobLedger } from './useJobLedger';
import { useSubagentRoster } from './useSubagentRoster';

const STOP_CONFIRM_MS = 3000;

const ENTRY_ICON: Record<SessionEntryKey, React.ReactNode> = {
  jobs: <TerminalIcon size={15} className="shrink-0" />,
  subagents: <AgentIcon size={15} className="shrink-0" />,
  goals: <ChecklistIcon size={15} className="shrink-0" />,
};

const VIEW_WIDTH: Record<SessionEntryKey, string> = {
  goals: 'w-[320px] max-w-[min(360px,100vw-32px)] max-h-[420px] overflow-y-auto scroll-visible',
  subagents: 'w-[336px] max-w-[min(400px,100vw-32px)] max-h-[min(560px,100vh-140px)] overflow-y-auto scroll-visible',
  jobs: 'w-[500px] max-w-[min(560px,100vw-32px)] max-h-[min(480px,100vh-140px)] overflow-auto scroll-visible',
};

const EntryBadge: React.FC<{ count: number }> = ({ count }) => {
  const text = formatEntryBadgeCount(count);
  if (text === null) return null;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-1 rounded-full bg-primary text-primary-foreground text-[10px] leading-[14px] font-medium text-center tabular-nums"
    >
      {text}
    </span>
  );
};

export interface SessionEntryMenuProps {
  goals: GoalCardView[];
  subagents: SubagentRow[];
  jobs: JobRow[];
  sessionId: string | null;
  sessionKey?: string | null;
  working: boolean;
  liveJobIds?: ReadonlySet<string> | null;
  onOpenGoal: (goal: GoalCardView) => void;
  onOpenSubagent: (row: SubagentRow) => void;
  railExpanded?: boolean;
  onToggleRail?: () => void;
}

/**
 * 桌面端顶栏合并会话活动入口（对齐移动端 `resolveTopBarSessionEntries`）。
 *
 * - 0 类：隐藏；
 * - 1 类：直显对应图标与运行中角标，点击直达列表；
 * - >= 2 类：显示 `MoreIcon` 与汇总角标，先展分类清单，再原位下钻到明细面板。
 */
export const SessionEntryMenu: React.FC<SessionEntryMenuProps> = React.memo(({
  goals,
  subagents,
  jobs,
  sessionId,
  sessionKey = null,
  working,
  liveJobIds,
  onOpenGoal,
  onOpenSubagent,
  railExpanded = true,
  onToggleRail,
}) => {
  const {
    mode: presentationMode,
    isOverridden,
    setOverride,
    clearOverride,
  } = useSessionPresentationMode(sessionKey);
  const [dropdownOpen, setDropdownOpen] = React.useState(false);
  const [activeView, setActiveView] = React.useState<SessionEntryKey | null>(null);
  const [stopped, setStopped] = React.useState<Record<string, string>>({});
  const [armed, setArmed] = React.useState<string | null>(null);
  const [stopping, setStopping] = React.useState<string | null>(null);
  const [stopError, setStopError] = React.useState<string | null>(null);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const armTimer = React.useRef<number | null>(null);

  React.useEffect(
    () => () => {
      if (armTimer.current !== null) window.clearTimeout(armTimer.current);
    },
    [],
  );

  const jobLedger = useJobLedger({
    jobs,
    sessionId,
    externalLiveJobIds: liveJobIds,
  });
  const activeJobs = React.useMemo(
    () => jobLedger.active.filter((job) => (stopped[job.id] ?? null) === null),
    [jobLedger.active, stopped],
  );

  const { ordered, statusOf, runningCount } = useSubagentRoster({
    sessionId,
    subagents,
    working,
  });

  const goalRunningCount = React.useMemo(
    () => goals.filter((goal) => isRunningGoal(goal.status)).length,
    [goals],
  );

  const plan = React.useMemo(
    () =>
      resolveTopBarSessionEntries(
        true,
        {
          goalCount: goals.length,
          goalRunningCount,
          subagentCount: ordered.length,
          subagentRunningCount: runningCount,
          jobCount: activeJobs.length,
          jobRunningCount: activeJobs.length,
        },
        presentationMode,
      ),
    [goals.length, goalRunningCount, ordered.length, runningCount, activeJobs.length, presentationMode],
  );

  // 会话详情态下常驻唯一「···」入口（承载模式切换与资源面板）；空会话若可切资源面板也保持一级菜单。
  const hasRootMenu = sessionId !== null || onToggleRail !== undefined;
  const effectiveView: SessionEntryKey | null =
    hasRootMenu ? activeView : plan.mode === 'single' ? (plan.singleEntry?.key ?? null) : activeView;

  // 若下钻视图对应的分类在运行中变空，自动退回一级清单。
  React.useEffect(() => {
    if (activeView !== null) {
      const stillPresent = plan.entries.some((entry) => entry.key === activeView);
      if (!stillPresent) setActiveView(null);
    }
  }, [plan, activeView]);

  // 走秒时钟仅在作业详情面板可见且存在活作业时开启。
  React.useEffect(() => {
    if (!dropdownOpen || effectiveView !== 'jobs' || activeJobs.length === 0) return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [dropdownOpen, effectiveView, activeJobs.length]);

  React.useEffect(() => {
    if (expandedId === null || activeJobs.some((job) => job.id === expandedId)) return;
    setExpandedId(null);
  }, [activeJobs, expandedId]);

  const requestStop = React.useCallback(
    (job: JobRow) => {
      const jobId = job.jobId;
      if (jobId === null || sessionId === null) return;
      if (armTimer.current !== null) window.clearTimeout(armTimer.current);
      if (armed !== job.id) {
        setStopError(null);
        setArmed(job.id);
        armTimer.current = window.setTimeout(() => setArmed(null), STOP_CONFIRM_MS);
        return;
      }
      setArmed(null);
      setStopping(job.id);
      void ipc
        .conversationStopJob(sessionId, jobId)
        .then((receipt) => {
          setStopped((current) => ({ ...current, [job.id]: receipt.reason ?? '已停止' }));
        })
        .catch((failure: unknown) => {
          setStopError(
            failure instanceof Error
              ? failure.message
              : typeof failure === 'string' && failure.length > 0
                ? failure
                : '停止作业失败',
          );
        })
        .finally(() => setStopping(null));
    },
    [armed, sessionId],
  );

  if (!hasRootMenu && plan.mode === 'none') return null;

  const singleEntry = !hasRootMenu && plan.mode === 'single' ? plan.singleEntry : null;
  const triggerLabel =
    singleEntry !== null
      ? entryAriaLabel(singleEntry.label, singleEntry.runningCount, singleEntry.totalCount)
      : hasRootMenu
        ? '会话菜单'
        : moreAriaLabel(plan.totalRunningCount, plan.entries.length);

  const menuClassName =
    effectiveView === null
      ? 'w-[244px] p-1.5 flex flex-col gap-1'
      : `p-1 flex flex-col gap-px ${VIEW_WIDTH[effectiveView]}`;

  const activeSummary =
    effectiveView === null
      ? null
      : (plan.entries.find((entry) => entry.key === effectiveView) ?? null);

  const handlePanelKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (activeView === null) return;
    if (event.key === 'ArrowLeft' || event.key === 'Backspace') {
      const target = event.target as HTMLElement | null;
      if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      event.stopPropagation();
      setActiveView(null);
    }
  };

  return (
    <Dropdown
      align="end"
      panelRole="menu"
      menuClassName={menuClassName}
      onOpenChange={(open) => {
        setDropdownOpen(open);
        if (!open) {
          setActiveView(null);
          setExpandedId(null);
        }
      }}
      trigger={({ open, toggle }) => (
        <button
          type="button"
          onClick={() => {
            setNowMs(Date.now());
            toggle();
          }}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={triggerLabel}
          title={triggerLabel}
          className={`relative w-7 h-7 inline-flex items-center justify-center shrink-0 rounded-sm text-text-secondary transition-colors duration-100 hover:text-text-primary hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus ${
            open ? 'bg-active text-text-primary' : ''
          }`}
        >
          {singleEntry !== null ? ENTRY_ICON[singleEntry.key] : <MoreIcon size={16} />}
          <EntryBadge count={plan.totalRunningCount} />
        </button>
      )}
    >
      {({ close }) => (
        <div className="flex flex-col gap-px" onKeyDown={handlePanelKeyDown}>
          {effectiveView === null && sessionId !== null && (
            <div className="px-1.5 pt-1 pb-2 flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-meta text-text-tertiary">显示模式</span>
                {isOverridden && (
                  <button
                    type="button"
                    onClick={() => clearOverride()}
                    className="text-micro text-text-tertiary hover:text-text-primary transition-colors duration-100"
                  >
                    恢复默认
                  </button>
                )}
              </div>
              <SegmentedControl<PresentationMode>
                label="当前会话显示模式"
                value={presentationMode}
                onChange={(next) => setOverride(next)}
                options={[
                  { value: 'everyday', label: '日常办公' },
                  { value: 'engineering', label: '软件工程' },
                ]}
              />
            </div>
          )}

          {effectiveView === null && sessionId !== null && plan.entries.length > 0 && (
            <div className="hairline-t border-border-hairline pt-1 flex flex-col gap-0.5">
              {plan.entries.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  role="menuitem"
                  aria-label={entryAriaLabel(entry.label, entry.runningCount, entry.totalCount)}
                  onClick={() => setActiveView(entry.key)}
                  className="w-full h-9 px-2.5 inline-flex items-center gap-2 rounded-sm text-left text-row text-text-primary transition-colors duration-100 hover:bg-hover"
                >
                  <span className="shrink-0 text-text-secondary">{ENTRY_ICON[entry.key]}</span>
                  <span className="flex-1 min-w-0 truncate">{entry.label}</span>
                  <span className="shrink-0 text-meta tabular-nums text-text-tertiary">
                    {entry.runningCount > 0
                      ? `${entry.runningCount}/${entry.totalCount}`
                      : entry.totalCount}
                  </span>
                  <ChevronRightIcon size={14} className="shrink-0 text-text-tertiary" />
                </button>
              ))}
            </div>
          )}

          {effectiveView === null && sessionId === null &&
            plan.entries.map((entry) => (
              <button
                key={entry.key}
                type="button"
                role="menuitem"
                aria-label={entryAriaLabel(entry.label, entry.runningCount, entry.totalCount)}
                onClick={() => setActiveView(entry.key)}
                className="w-full h-9 px-2.5 inline-flex items-center gap-2 rounded-sm text-left text-row text-text-primary transition-colors duration-100 hover:bg-hover"
              >
                <span className="shrink-0 text-text-secondary">{ENTRY_ICON[entry.key]}</span>
                <span className="flex-1 min-w-0 truncate">{entry.label}</span>
                <span className="shrink-0 text-meta tabular-nums text-text-tertiary">
                  {entry.runningCount > 0
                    ? `${entry.runningCount}/${entry.totalCount}`
                    : entry.totalCount}
                </span>
                <ChevronRightIcon size={14} className="shrink-0 text-text-tertiary" />
              </button>
            ))}

          {effectiveView === null && onToggleRail !== undefined && (
            <div
              className={
                sessionId !== null || plan.entries.length > 0
                  ? 'hairline-t border-border-hairline pt-1'
                  : undefined
              }
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  onToggleRail();
                }}
                className="w-full h-9 px-2.5 inline-flex items-center gap-2 rounded-sm text-left text-row text-text-primary transition-colors duration-100 hover:bg-hover"
              >
                <PanelRightIcon size={15} className="shrink-0 text-text-secondary" />
                <span className="flex-1 min-w-0 truncate">
                  {railExpanded ? '收起资源面板' : '资源面板'}
                </span>
              </button>
            </div>
          )}

          {effectiveView !== null && (sessionId !== null || plan.mode === 'more') && (
            <div className="flex items-center gap-1 px-1 pb-1 mb-0.5 hairline-b border-border-hairline">
              <button
                type="button"
                onClick={() => setActiveView(null)}
                className="h-7 px-1.5 inline-flex items-center gap-0.5 rounded-sm text-meta text-text-secondary transition-colors duration-100 hover:bg-hover hover:text-text-primary"
              >
                <ChevronLeftIcon size={13} />
                <span>返回</span>
              </button>
              <span className="flex-1 min-w-0 flex items-center gap-1.5 px-1 text-row font-medium text-text-primary">
                <span className="shrink-0 text-text-secondary">{ENTRY_ICON[effectiveView]}</span>
                <span className="truncate">{activeSummary?.label ?? ''}</span>
              </span>
              {activeSummary !== null && (
                <span className="shrink-0 pr-1.5 text-meta tabular-nums text-text-tertiary">
                  {activeSummary.runningCount > 0
                    ? `${activeSummary.runningCount}/${activeSummary.totalCount}`
                    : activeSummary.totalCount}
                </span>
              )}
            </div>
          )}

          {effectiveView === 'goals' && (
            <>
              {plan.mode === 'single' && <SectionHeader first label={`目标 ${goals.length}`} />}
              {goals.map((goal) => (
                <GoalLine
                  key={goal.goalId}
                  goal={goal}
                  now={nowMs}
                  onOpen={() => {
                    close();
                    onOpenGoal(goal);
                  }}
                />
              ))}
            </>
          )}

          {effectiveView === 'subagents' && (
            <>
              {plan.mode === 'single' && (
                <SectionHeader
                  first
                  label={
                    runningCount > 0
                      ? `子代理 ${runningCount}/${ordered.length}`
                      : `子代理 ${ordered.length}`
                  }
                />
              )}
              {ordered.map((row) => (
                <SubagentLine
                  key={row.agentId}
                  row={row}
                  effectiveStatus={statusOf(row)}
                  onOpen={() => {
                    close();
                    onOpenSubagent(row);
                  }}
                />
              ))}
            </>
          )}

          {effectiveView === 'jobs' && (
            <>
              <SectionHeader first label={`进行中 ${activeJobs.length}`} />
              {activeJobs.map((job) => (
                <JobLine
                  key={job.id}
                  job={job}
                  sessionId={sessionId}
                  stoppedReason={null}
                  live={jobLedger.isLive(job)}
                  expanded={expandedId === job.id}
                  armed={armed === job.id}
                  stopping={stopping === job.id}
                  nowMs={nowMs}
                  onToggle={() =>
                    setExpandedId((current) => (current === job.id ? null : job.id))
                  }
                  onStop={requestStop}
                />
              ))}
              {stopError !== null && (
                <span className="block px-2 py-1 text-meta text-danger">{stopError}</span>
              )}
            </>
          )}
        </div>
      )}
    </Dropdown>
  );
});
SessionEntryMenu.displayName = 'SessionEntryMenu';

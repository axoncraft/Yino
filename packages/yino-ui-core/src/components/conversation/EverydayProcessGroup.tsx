import React from 'react';
import { projectEverydayProcessGroup } from '../../conversation/everydayProcess';
import type { TranscriptCell } from '../../conversation/transcript/state';
import { formatDurationMillisCompact } from '../../conversation/format';
import { ChecklistIcon } from '../../icons';
import { StateDot } from '../ui/surfaces';
import { DisclosureBody, DisclosureRow } from './DisclosureRow';

export interface EverydayProcessGroupProps {
  cells: readonly TranscriptCell[];
  turnSettledOk: boolean;
  /** 外层已有展开的折叠抬头时直接平铺步骤明细，不再套第二层折叠与边框。 */
  flat?: boolean;
  /** 是否属于当前最新一轮：最新一轮默认展开过程步骤（纯思考收口后自动收起），历史轮默认折叠。 */
  live?: boolean;
}

function sameCellRefs(
  a: readonly TranscriptCell[],
  b: readonly TranscriptCell[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * 日常办公模式下的过程摘要。
 *
 * - 外层已展开（`flat=true`）：直接平铺去重后的中文步骤明细，避免多层折叠；
 * - 未折叠轮次（`flat=false`）：单层简洁无框折叠行，展开后呈现中文步骤明细；
 * - 模式切换统一由会话详情顶部 `···` 菜单承载，明细内不重复放置切换入口。
 */
export const EverydayProcessGroup: React.FC<EverydayProcessGroupProps> = React.memo(({
  cells,
  turnSettledOk,
  flat = false,
  live = false,
}) => {
  const projection = React.useMemo(
    () => projectEverydayProcessGroup(cells, turnSettledOk),
    [cells, turnSettledOk],
  );
  const hasSteps = projection.steps.length > 0;
  const reasoningRunning = !hasSteps && projection.running;
  const [open, setOpen] = React.useState(() => live && (hasSteps || projection.running));
  const prevLiveRef = React.useRef(live);
  const prevHasStepsRef = React.useRef(hasSteps);
  const prevReasoningRunningRef = React.useRef(reasoningRunning);

  React.useEffect(() => {
    const prevLive = prevLiveRef.current;
    const prevHasSteps = prevHasStepsRef.current;
    const prevReasoningRunning = prevReasoningRunningRef.current;
    prevLiveRef.current = live;
    prevHasStepsRef.current = hasSteps;
    prevReasoningRunningRef.current = reasoningRunning;

    if (prevLive !== live) {
      setOpen(live && (hasSteps || projection.running));
      return undefined;
    }
    if (live && !prevHasSteps && hasSteps) {
      setOpen(true);
      return undefined;
    }
    if (!hasSteps && prevReasoningRunning && !projection.running) {
      // 纯思考无工具步骤且刚收口时延时自动收起，与软件工程模式 ReasoningBlock 一致。
      const timer = window.setTimeout(() => setOpen(false), 180);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [hasSteps, live, projection.running, reasoningRunning]);

  if (!projection.visible) return null;

  const meta =
    projection.totalDurationMs !== null && projection.totalDurationMs >= 1000
      ? formatDurationMillisCompact(projection.totalDurationMs)
      : undefined;

  const hasBody =
    projection.steps.length > 0 ||
    (projection.reasoningOnlyText !== null && projection.reasoningOnlyText.length > 0);

  if (!hasBody && (flat || !projection.running)) {
    return null;
  }

  const bodyContent = projection.steps.length > 0 ? (
    <ul className="space-y-0.5 pr-1">
      {projection.steps.map((step) => {
        const dotState = step.running
          ? 'ongoing'
          : step.tone === 'danger'
            ? 'error'
            : 'done';
        return (
          <li
            key={step.id}
            className="min-h-6 px-1 flex items-center gap-2 text-row"
          >
            <StateDot state={dotState} className="shrink-0" />
            <span
              className={`flex-1 min-w-0 truncate ${
                step.tone === 'muted'
                  ? 'text-text-tertiary'
                  : step.tone === 'danger'
                    ? 'text-danger'
                    : 'text-text-secondary'
              }`}
            >
              {step.label}
              {step.count > 1 && (
                <span className="ml-1 text-meta tabular-nums text-text-tertiary">
                  ×{step.count}
                </span>
              )}
            </span>
            {step.note !== undefined && (
              <span
                className={`shrink-0 text-micro ${
                  step.tone === 'danger' ? 'text-danger' : 'text-text-tertiary'
                }`}
              >
                {step.note}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  ) : projection.reasoningOnlyText !== null && projection.reasoningOnlyText.length > 0 ? (
    <p className="px-1 py-0.5 text-meta text-text-secondary whitespace-pre-wrap break-words leading-5">
      {projection.reasoningOnlyText}
    </p>
  ) : null;

  if (flat) {
    return (
      <div
        className="w-full"
        data-everyday-process
        data-everyday-flat="true"
        data-everyday-running={projection.running ? 'true' : 'false'}
      >
        <DisclosureBody>{bodyContent}</DisclosureBody>
      </div>
    );
  }

  return (
    <div
      className="w-full"
      data-everyday-process
      data-everyday-running={projection.running ? 'true' : 'false'}
    >
      <DisclosureRow
        open={open}
        onToggle={() => setOpen((value) => !value)}
        icon={<ChecklistIcon size={14} />}
        label={projection.running ? '进行中' : '处理'}
        title={projection.headline}
        titleText={projection.headline}
        meta={meta}
        active={projection.running}
      />

      {open && bodyContent !== null && <DisclosureBody>{bodyContent}</DisclosureBody>}
    </div>
  );
}, (prev, next) =>
  prev.turnSettledOk === next.turnSettledOk &&
  prev.flat === next.flat &&
  prev.live === next.live &&
  sameCellRefs(prev.cells, next.cells));
EverydayProcessGroup.displayName = 'EverydayProcessGroup';

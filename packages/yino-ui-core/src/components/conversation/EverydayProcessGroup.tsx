import React from 'react';
import { projectEverydayProcessGroup } from '../../conversation/everydayProcess';
import type { TranscriptCell } from '../../conversation/transcript/state';
import { formatDurationMillisCompact } from '../../conversation/format';
import { ChecklistIcon } from '../../icons';
import { StateDot } from '../ui/surfaces';
import { DisclosureBody, DisclosureRow } from './DisclosureRow';
import { LATEST_PROCESS_ROW_LIMIT } from './turnWindow';

export interface EverydayProcessGroupProps {
  cells: readonly TranscriptCell[];
  turnSettledOk: boolean;
  /** 外层已有展开的折叠抬头时直接平铺步骤明细，不再套第二层折叠与边框。 */
  flat?: boolean;
  /** 是否属于当前最新一轮：最新一轮含过程步骤时默认展开，纯思考过程全程不自动展开，历史轮默认折叠。 */
  live?: boolean;
  /** 所属轮次是否最新一轮：最新一轮的过程步骤共享 10 行窗口（连同轮更早的过程分组）。默认跟随 live。 */
  latestTurn?: boolean;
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
 * - 最新一轮的步骤同样受 10 行窗口约束：超过上限时只展开最近 10 步，
 *   更早的收成一根 `DisclosureRow`，点开原位恢复，不回放也不请求数据；
 * - 模式切换统一由会话详情顶部 `···` 菜单承载，明细内不重复放置切换入口。
 */
export const EverydayProcessGroup: React.FC<EverydayProcessGroupProps> = React.memo(({
  cells,
  turnSettledOk,
  flat = false,
  live = false,
  latestTurn = live,
}) => {
  const projection = React.useMemo(
    () => projectEverydayProcessGroup(cells, turnSettledOk),
    [cells, turnSettledOk],
  );
  const hasSteps = projection.steps.length > 0;
  const [open, setOpen] = React.useState(() => live && hasSteps);
  const [allStepsVisible, setAllStepsVisible] = React.useState(false);
  const prevLiveRef = React.useRef(live);
  const prevHasStepsRef = React.useRef(hasSteps);

  React.useEffect(() => {
    const prevLive = prevLiveRef.current;
    const prevHasSteps = prevHasStepsRef.current;
    prevLiveRef.current = live;
    prevHasStepsRef.current = hasSteps;

    if (prevLive !== live) {
      setOpen(live && hasSteps);
      if (!live) setAllStepsVisible(false);
      return;
    }
    if (live && !prevHasSteps && hasSteps) {
      setOpen(true);
    }
  }, [hasSteps, live]);

  React.useEffect(() => {
    if (!latestTurn) setAllStepsVisible(false);
  }, [latestTurn]);

  if (!projection.visible) return null;

  const meta =
    projection.totalDurationMs !== null && projection.totalDurationMs >= 1000
      ? formatDurationMillisCompact(projection.totalDurationMs)
      : undefined;

  const stepCount = projection.steps.length;
  const hiddenStepCount =
    latestTurn && !allStepsVisible && stepCount > LATEST_PROCESS_ROW_LIMIT
      ? stepCount - LATEST_PROCESS_ROW_LIMIT
      : 0;
  const visibleSteps =
    hiddenStepCount > 0 ? projection.steps.slice(hiddenStepCount) : projection.steps;

  const hasBody =
    stepCount > 0 ||
    (projection.reasoningOnlyText !== null && projection.reasoningOnlyText.length > 0);

  if (!hasBody && (flat || !projection.running)) {
    return null;
  }

  const bodyContent = stepCount > 0 ? (
    <>
      {hiddenStepCount > 0 && (
        <DisclosureRow
          open={false}
          onToggle={() => setAllStepsVisible(true)}
          title={`更早的 ${hiddenStepCount} 行过程已收起`}
          titleText={`展开这 ${hiddenStepCount} 行已收起的过程`}
        />
      )}
      <ul className="space-y-0.5 pr-1">
        {visibleSteps.map((step) => {
          const dotState = step.running
            ? 'ongoing'
            : step.tone === 'danger'
              ? 'error'
              : step.tone === 'muted'
                ? 'idle'
                : 'done';
          const displayLabel = step.running ? step.activeLabel : step.label;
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
                {displayLabel}
                {step.detail !== null && (
                  <span className="text-meta text-text-tertiary">
                    {' · '}
                    {step.detail}
                  </span>
                )}
                {step.count > 1 && (
                  <span className="ml-1 text-meta tabular-nums text-text-tertiary">
                    （{step.count} 次）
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
    </>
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
  prev.latestTurn === next.latestTurn &&
  sameCellRefs(prev.cells, next.cells));
EverydayProcessGroup.displayName = 'EverydayProcessGroup';

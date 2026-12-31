import React from 'react';
import type { PresentationMode } from '../types';
import {
  changedFilesOf,
  changeTotals,
  type ChangedFile,
  type NotificationCell,
  type PlanProjection,
  type TurnState,
} from './transcript';
import { planSettled, planStepKind } from './planStatus';

export type DockCellKey = 'plan' | 'diff' | 'notify';

export interface DockDiffSource {
  turnId: string;
  turnNumber: number;
  files: ChangedFile[];
}

export interface DockCellSummary {
  key: DockCellKey;
  label: string;
  meta: string;
  runningCount: number;
}

export interface DockCellsPlan {
  mode: 'none' | 'single' | 'grouped';
  singleKey: DockCellKey | null;
  entries: DockCellSummary[];
  totalRunningCount: number;
  summaryText: string;
}

/** 仅在最新轮次的 `changes` 引用发生变化时重算改动文件列表，流式文本输出期间零开销。 */
export function useLatestTurnDiff(turns: readonly TurnState[]): DockDiffSource | null {
  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : null;
  const lastTurnId = lastTurn?.id ?? null;
  const lastTurnNumber = turns.length;
  const lastTurnChanges = lastTurn?.changes ?? null;

  return React.useMemo(() => {
    if (lastTurnId === null || lastTurnChanges === null) return null;
    const files = changedFilesOf(lastTurnChanges);
    if (files.length === 0) return null;
    return {
      turnId: lastTurnId,
      turnNumber: lastTurnNumber,
      files,
    };
  }, [lastTurnId, lastTurnNumber, lastTurnChanges]);
}

/**
 * 规划输入坞上方 plan / diff / notify 三类单元格的呈现形态：
 * - 0 类：隐藏；
 * - 1 类：保持原位单卡直显；
 * - >= 2 类：收敛为单行入口，点击向上展开两级浮层（零正文布局抖动）。
 */
export function resolveDockCellsPlan(input: {
  plan: PlanProjection | null;
  diff: DockDiffSource | null;
  notifications: readonly NotificationCell[];
  presentationMode?: PresentationMode;
}): DockCellsPlan {
  const everyday = input.presentationMode === 'everyday';
  const entries: DockCellSummary[] = [];

  if (input.plan !== null && input.plan.steps.length > 0 && !planSettled(input.plan.steps)) {
    let running = 0;
    let pending = 0;
    let completed = 0;
    for (const step of input.plan.steps) {
      const kind = planStepKind(step.status);
      if (kind === 'running') running += 1;
      else if (kind === 'completed') completed += 1;
      else if (kind === 'pending') pending += 1;
    }
    const metaParts: string[] = [];
    if (running > 0) metaParts.push(`${running} 进行中`);
    else if (pending > 0) metaParts.push(`${pending} 待处理`);
    else if (completed > 0) metaParts.push(`${completed} 已完成`);
    entries.push({
      key: 'plan',
      label: '计划',
      meta: metaParts.join(' · ') || `${input.plan.steps.length} 步`,
      runningCount: running,
    });
  }

  if (input.diff !== null && input.diff.files.length > 0) {
    if (everyday) {
      entries.push({
        key: 'diff',
        label: '文件',
        meta: `${input.diff.files.length} 个文件`,
        runningCount: 0,
      });
    } else {
      const totals = changeTotals(input.diff.files);
      entries.push({
        key: 'diff',
        label: '改动',
        meta: `${input.diff.files.length} 文件 +${totals.added}/-${totals.removed}`,
        runningCount: 0,
      });
    }
  }

  if (input.notifications.length > 0) {
    let running = 0;
    for (const cell of input.notifications) {
      if (cell.status === 'running') running += 1;
    }
    entries.push({
      key: 'notify',
      label: '通知',
      meta: running > 0 ? `${running} 运行中` : `${input.notifications.length} 条`,
      runningCount: running,
    });
  }

  if (entries.length === 0) {
    return {
      mode: 'none',
      singleKey: null,
      entries: [],
      totalRunningCount: 0,
      summaryText: '',
    };
  }

  if (entries.length === 1) {
    const only = entries[0];
    return {
      mode: 'single',
      singleKey: only.key,
      entries,
      totalRunningCount: only.runningCount,
      summaryText: `${only.label} ${only.meta}`,
    };
  }

  const totalRunningCount = entries.reduce((sum, item) => sum + item.runningCount, 0);
  const summaryText = entries
    .map((item) => {
      if (item.key === 'plan') return `计划 ${item.meta}`;
      if (item.key === 'diff') {
        return everyday
          ? `文件 ${input.diff?.files.length ?? 0} 个`
          : `改动 ${input.diff?.files.length ?? 0} 文件`;
      }
      return `通知 ${input.notifications.length}`;
    })
    .join(' · ');

  return {
    mode: 'grouped',
    singleKey: null,
    entries,
    totalRunningCount,
    summaryText,
  };
}

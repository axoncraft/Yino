/*
 * 顶栏会话活动入口（后台任务 / 子代理 / 目标）的统一规划层。
 *
 * 桌面端与移动端共用同一份决策口径：
 * - 三类总数均为 0 时不渲染入口；
 * - 仅一类有数据时直接显示该类图标与运行中角标；
 * - 两类及以上有数据时收敛为单个更多（三个点）图标与汇总运行中角标；
 * - 角标只统计运行中数量，已结束绝不计入。
 */

import type { PresentationMode } from '../types';

export type SessionEntryKey = 'jobs' | 'subagents' | 'goals';

export interface SessionEntryCounts {
  goalCount: number;
  goalRunningCount: number;
  subagentCount: number;
  subagentRunningCount: number;
  jobCount: number;
  jobRunningCount: number;
}

export interface SessionEntrySummary {
  key: SessionEntryKey;
  label: string;
  totalCount: number;
  runningCount: number;
}

export interface TopBarSessionEntryPlan {
  mode: 'none' | 'single' | 'more';
  entries: SessionEntrySummary[];
  singleEntry: SessionEntrySummary | null;
  totalRunningCount: number;
}

function nonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** 决策会话顶栏右上角合并入口形态。 */
export function resolveTopBarSessionEntries(
  enabled: boolean,
  counts: SessionEntryCounts,
  presentationMode: PresentationMode = 'engineering',
): TopBarSessionEntryPlan {
  if (!enabled) {
    return {
      mode: 'none',
      entries: [],
      singleEntry: null,
      totalRunningCount: 0,
    };
  }

  const everyday = presentationMode === 'everyday';
  const candidates: SessionEntrySummary[] = [
    {
      key: 'jobs',
      label: everyday ? '后台处理中' : '后台任务',
      totalCount: nonNegativeInt(counts.jobCount),
      runningCount: nonNegativeInt(counts.jobRunningCount),
    },
    {
      key: 'subagents',
      label: everyday ? '并行协作' : '子代理',
      totalCount: nonNegativeInt(counts.subagentCount),
      runningCount: nonNegativeInt(counts.subagentRunningCount),
    },
    {
      key: 'goals',
      label: everyday ? '任务进度' : '目标',
      totalCount: nonNegativeInt(counts.goalCount),
      runningCount: nonNegativeInt(counts.goalRunningCount),
    },
  ];

  // 日常办公模式下：仅保留运行中的后台任务/并行协作，任务进度（目标）保持可见。
  const entries = candidates.filter((entry) => {
    if (entry.totalCount <= 0) return false;
    if (everyday && (entry.key === 'jobs' || entry.key === 'subagents')) {
      return entry.runningCount > 0;
    }
    return true;
  });
  if (entries.length === 0) {
    return {
      mode: 'none',
      entries: [],
      singleEntry: null,
      totalRunningCount: 0,
    };
  }
  if (entries.length === 1) {
    return {
      mode: 'single',
      entries,
      singleEntry: entries[0],
      totalRunningCount: entries[0].runningCount,
    };
  }
  return {
    mode: 'more',
    entries,
    singleEntry: null,
    totalRunningCount: entries.reduce((sum, entry) => sum + entry.runningCount, 0),
  };
}

/** 角标只呈现运行中数量：0 及以下不显示角标，超过 99 折算为 99+。 */
export function formatEntryBadgeCount(runningCount: number): string | null {
  const normalized = nonNegativeInt(runningCount);
  if (normalized === 0) return null;
  return normalized > 99 ? '99+' : String(normalized);
}

/** 单个入口按钮与菜单行的无障碍标签，同时交代运行中数与历史总数。 */
export function entryAriaLabel(label: string, runningCount: number, totalCount: number): string {
  const running = nonNegativeInt(runningCount);
  const total = nonNegativeInt(totalCount);
  if (running > 0) {
    return `${label}（${running} 个运行中，共 ${total} 个）`;
  }
  return `${label}（共 ${total} 个，全部已结束）`;
}

/** 三个点收敛按钮的无障碍标签。 */
export function moreAriaLabel(totalRunningCount: number, categoryCount: number): string {
  const running = nonNegativeInt(totalRunningCount);
  const categories = nonNegativeInt(categoryCount);
  if (running > 0) {
    return `更多会话入口（${categories} 类，${running} 个运行中）`;
  }
  return `更多会话入口（${categories} 类，全部已结束）`;
}

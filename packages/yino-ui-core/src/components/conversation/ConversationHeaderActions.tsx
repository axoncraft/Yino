import React from 'react';
import { SessionEntryMenu } from './SessionEntryMenu';
import type { JobRow, SubagentRow } from '../../conversation/transcript';
import type { GoalCardView } from '../../goalTypes';

/*
 * 指标条右侧的操作区。
 *
 * 目标、后台任务、子代理、会话级显示模式与资源面板统一合并为单枚 `···` 入口 `SessionEntryMenu`。
 */

export const ConversationHeaderActions: React.FC<{
  subagents: SubagentRow[];
  jobs: JobRow[];
  /** 本会话创建的目标；为空时不计入入口分类。 */
  goals: GoalCardView[];
  /** 点目标行进入它的执行会话。 */
  onOpenGoal: (goal: GoalCardView) => void;
  /** 当前会话车道；停止作业时作为归属参数。 */
  sessionId: string | null;
  /** 会话键值；用于读取单会话临时使用模式覆盖。 */
  sessionKey?: string | null;
  /** 当前会话是否有文件改动。 */
  hasChangedFiles?: boolean;
  /** 本视图是否有正在跑的轮次：子代理名册只在这段窗口里按间隔对账。 */
  working: boolean;
  /** 上层已拉取的活作业标识集合，复用以避免重复轮询。 */
  liveJobIds?: ReadonlySet<string> | null;
  onOpenSubagent: (row: SubagentRow) => void;
  railExpanded: boolean;
  onToggleRail: () => void;
}> = ({
  subagents,
  jobs,
  goals,
  onOpenGoal,
  sessionId,
  sessionKey = null,
  working,
  liveJobIds,
  onOpenSubagent,
  railExpanded,
  onToggleRail,
}) => (
  <SessionEntryMenu
    goals={goals}
    subagents={subagents}
    jobs={jobs}
    sessionId={sessionId}
    sessionKey={sessionKey}
    working={working}
    liveJobIds={liveJobIds}
    onOpenGoal={onOpenGoal}
    onOpenSubagent={onOpenSubagent}
    railExpanded={railExpanded}
    onToggleRail={onToggleRail}
  />
);

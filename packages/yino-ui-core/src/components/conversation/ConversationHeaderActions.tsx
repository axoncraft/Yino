import React from 'react';
import { IconButton } from '../ui/controls';
import { PanelRightIcon } from '../../icons';
import { SessionEntryMenu } from './SessionEntryMenu';
import type { JobRow, SubagentRow } from '../../conversation/transcript';
import type { GoalCardView } from '../../goalTypes';

/*
 * 指标条右侧的操作区。
 *
 * 目标、后台任务与子代理合并为单枚纯图标入口 `SessionEntryMenu`，
 * 右侧栏入口只在收起态出现，展开后收起动作归面板自己的 tab 条末端。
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
  working,
  liveJobIds,
  onOpenSubagent,
  railExpanded,
  onToggleRail,
}) => (
  <>
    <SessionEntryMenu
      goals={goals}
      subagents={subagents}
      jobs={jobs}
      sessionId={sessionId}
      working={working}
      liveJobIds={liveJobIds}
      onOpenGoal={onOpenGoal}
      onOpenSubagent={onOpenSubagent}
    />
    {!railExpanded && (
      <IconButton label="展开资源面板" data-rail-expand onClick={onToggleRail}>
        <PanelRightIcon size={16} />
      </IconButton>
    )}
  </>
);

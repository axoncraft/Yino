import type { MobileConversationMeta } from './mobileConversationViewTypes';

export {
  entryAriaLabel,
  formatEntryBadgeCount,
  moreAriaLabel,
  resolveTopBarSessionEntries,
  type SessionEntryCounts,
  type SessionEntryKey,
  type SessionEntrySummary,
  type TopBarSessionEntryPlan,
} from '@yino/ui-core/conversation/sessionEntries';

/** 浅比较会话顶栏元数据，避免字段未变时触发外壳整树重渲染。 */
export function sameMobileConversationMeta(
  previous: MobileConversationMeta,
  next: MobileConversationMeta,
): boolean {
  return (
    previous.modelLabel === next.modelLabel &&
    previous.working === next.working &&
    previous.inSessionDetail === next.inSessionDetail &&
    previous.writable === next.writable &&
    previous.goalCount === next.goalCount &&
    previous.goalRunningCount === next.goalRunningCount &&
    previous.subagentCount === next.subagentCount &&
    previous.subagentRunningCount === next.subagentRunningCount &&
    previous.jobCount === next.jobCount &&
    previous.jobRunningCount === next.jobRunningCount
  );
}

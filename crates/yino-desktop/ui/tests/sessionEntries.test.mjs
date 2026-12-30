import test from 'node:test';
import assert from 'node:assert/strict';
import {
  entryAriaLabel,
  formatEntryBadgeCount,
  moreAriaLabel,
  resolveTopBarSessionEntries,
} from '../../../../packages/yino-ui-core/src/conversation/sessionEntries.ts';

test('桌面端共用 sessionEntries 规划：0 类隐藏、1 类直显、>=2 类折叠', () => {
  const none = resolveTopBarSessionEntries(true, {
    goalCount: 0,
    goalRunningCount: 0,
    subagentCount: 0,
    subagentRunningCount: 0,
    jobCount: 0,
    jobRunningCount: 0,
  });
  assert.equal(none.mode, 'none');

  const single = resolveTopBarSessionEntries(true, {
    goalCount: 2,
    goalRunningCount: 1,
    subagentCount: 0,
    subagentRunningCount: 0,
    jobCount: 0,
    jobRunningCount: 0,
  });
  assert.equal(single.mode, 'single');
  assert.equal(single.singleEntry?.key, 'goals');
  assert.equal(single.totalRunningCount, 1);

  const more = resolveTopBarSessionEntries(true, {
    goalCount: 1,
    goalRunningCount: 0,
    subagentCount: 3,
    subagentRunningCount: 2,
    jobCount: 1,
    jobRunningCount: 1,
  });
  assert.equal(more.mode, 'more');
  assert.equal(more.entries.length, 3);
  assert.equal(more.totalRunningCount, 3);
  assert.equal(formatEntryBadgeCount(more.totalRunningCount), '3');
  assert.equal(formatEntryBadgeCount(120), '99+');
  assert.equal(entryAriaLabel('目标', 1, 2), '目标（1 个运行中，共 2 个）');
  assert.equal(moreAriaLabel(3, 3), '更多会话入口（3 类，3 个运行中）');
});

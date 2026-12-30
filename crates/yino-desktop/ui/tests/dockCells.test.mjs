import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveDockCellsPlan } from '../src/conversation/dockCells.ts';
import { ConversationDockTray } from '../src/components/conversation/ConversationDockTray.tsx';

const ACTIVE_PLAN = {
  title: '优化方案',
  steps: [
    { step: '排查原因', status: 'completed' },
    { step: '修改代码', status: 'in_progress' },
  ],
};

const SETTLED_PLAN = {
  title: '已完成计划',
  steps: [{ step: '全部完成', status: 'completed' }],
};

const DIFF_SOURCE = {
  turnId: 'turn-1',
  turnNumber: 1,
  files: [
    {
      path: 'src/app.ts',
      kind: 'update',
      movePath: null,
      added: 12,
      removed: 4,
      segments: [],
    },
  ],
};

const NOTIFICATIONS = [
  {
    id: 'n1',
    role: 'notification',
    notificationId: 'n1',
    kind: 'notification',
    title: '构建进度',
    summary: '正在编译',
    status: 'running',
    icon: 'clock',
    wake: false,
    atMs: 1_800_000_000_000,
    links: [],
  },
];

test('dockCells 规划：0 类隐藏，1 类直显，>=2 类收敛为两级入口', () => {
  assert.equal(resolveDockCellsPlan({ plan: null, diff: null, notifications: [] }).mode, 'none');
  assert.equal(
    resolveDockCellsPlan({ plan: SETTLED_PLAN, diff: null, notifications: [] }).mode,
    'none',
  );

  const singlePlan = resolveDockCellsPlan({ plan: ACTIVE_PLAN, diff: null, notifications: [] });
  assert.equal(singlePlan.mode, 'single');
  assert.equal(singlePlan.singleKey, 'plan');

  const planAndDiff = resolveDockCellsPlan({ plan: ACTIVE_PLAN, diff: DIFF_SOURCE, notifications: [] });
  assert.equal(planAndDiff.mode, 'grouped');
  assert.deepEqual(planAndDiff.entries.map((e) => e.key), ['plan', 'diff']);

  const planAndNotify = resolveDockCellsPlan({
    plan: ACTIVE_PLAN,
    diff: null,
    notifications: NOTIFICATIONS,
  });
  assert.equal(planAndNotify.mode, 'grouped');
  assert.equal(planAndNotify.totalRunningCount, 2);

  const diffAndNotify = resolveDockCellsPlan({
    plan: null,
    diff: DIFF_SOURCE,
    notifications: NOTIFICATIONS,
  });
  assert.equal(diffAndNotify.mode, 'grouped');
  assert.deepEqual(diffAndNotify.entries.map((e) => e.key), ['diff', 'notify']);

  const allThree = resolveDockCellsPlan({
    plan: ACTIVE_PLAN,
    diff: DIFF_SOURCE,
    notifications: NOTIFICATIONS,
  });
  assert.equal(allThree.mode, 'grouped');
  assert.equal(allThree.entries.length, 3);
});

test('ConversationDockTray：单类直出原卡片，多类收敛为单行入口且不渲染二级正文', () => {
  const singleHtml = renderToStaticMarkup(
    React.createElement(ConversationDockTray, {
      sessionKey: 's1',
      plan: ACTIVE_PLAN,
      diff: null,
      notifications: [],
    }),
  );
  assert.match(singleHtml, /data-testid="plan-dock"/);

  const singleDiffHtml = renderToStaticMarkup(
    React.createElement(ConversationDockTray, {
      sessionKey: 's1',
      plan: null,
      diff: DIFF_SOURCE,
      notifications: [],
    }),
  );
  assert.match(singleDiffHtml, /data-testid="diff-dock"/);

  const singleNotifyHtml = renderToStaticMarkup(
    React.createElement(ConversationDockTray, {
      sessionKey: 's1',
      plan: null,
      diff: null,
      notifications: NOTIFICATIONS,
    }),
  );
  assert.match(singleNotifyHtml, /data-testid="notification-dock"/);

  const groupedHtml = renderToStaticMarkup(
    React.createElement(ConversationDockTray, {
      sessionKey: 's1',
      plan: ACTIVE_PLAN,
      diff: DIFF_SOURCE,
      notifications: NOTIFICATIONS,
    }),
  );
  assert.match(groupedHtml, /data-testid="dock-cells-tray"/);
  assert.match(groupedHtml, /3 项/);
  assert.doesNotMatch(groupedHtml, /修改代码/, '折叠态不应提前渲染二级明细');
});

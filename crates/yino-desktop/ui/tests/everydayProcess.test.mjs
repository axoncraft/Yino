import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EverydayProcessGroup } from '../../../../packages/yino-ui-core/src/components/conversation/EverydayProcessGroup.tsx';
import { ConversationHeader } from '../../../../packages/yino-ui-core/src/components/conversation/ConversationHeader.tsx';
import { TranscriptCellView } from '../../../../packages/yino-ui-core/src/components/conversation/Transcript.tsx';
import {
  everydayFriendlyFoldedSummary,
  everydayToolAction,
  isEverydayHiddenCell,
  projectEverydayProcessGroup,
} from '../../../../packages/yino-ui-core/src/conversation/everydayProcess.ts';
import {
  applyGlobalPresentationMode,
  getGlobalPresentationMode,
  isSessionPresentationOverridden,
  resetPresentationModeStoreForTest,
  resolveSessionPresentationMode,
  setSessionPresentationMode,
  subscribeSessionPresentationMode,
} from '../../../../packages/yino-ui-core/src/presentationMode.ts';
import { resolveDockCellsPlan } from '../../../../packages/yino-ui-core/src/conversation/dockCells.ts';
import { workingStatusPrimary } from '../../../../packages/yino-ui-core/src/conversation/transcript/derive.ts';
import { deriveTurnProgress } from '../../../../packages/yino-ui-core/src/conversation/turnProgress.ts';

test('presentationMode 全局默认日常办公，单会话临时覆盖优先于全局默认', () => {
  resetPresentationModeStoreForTest('everyday');
  assert.equal(getGlobalPresentationMode(), 'everyday');
  assert.equal(resolveSessionPresentationMode('ws:s1'), 'everyday');
  assert.equal(isSessionPresentationOverridden('ws:s1'), false);

  setSessionPresentationMode('ws:s1', 'engineering');
  assert.equal(resolveSessionPresentationMode('ws:s1'), 'engineering');
  assert.equal(resolveSessionPresentationMode('ws:s2'), 'everyday');
  assert.equal(isSessionPresentationOverridden('ws:s1'), true);
  assert.equal(isSessionPresentationOverridden('ws:s2'), false);

  // 切回与全局一致的值时自动清除覆盖标记。
  setSessionPresentationMode('ws:s1', 'everyday');
  assert.equal(isSessionPresentationOverridden('ws:s1'), false);

  // 显式清除覆盖。
  setSessionPresentationMode('ws:s1', 'engineering');
  setSessionPresentationMode('ws:s1', null);
  assert.equal(resolveSessionPresentationMode('ws:s1'), 'everyday');
  assert.equal(isSessionPresentationOverridden('ws:s1'), false);

  applyGlobalPresentationMode('engineering');
  assert.equal(resolveSessionPresentationMode('ws:s2'), 'engineering');
  resetPresentationModeStoreForTest('everyday');
});

test('isEverydayHiddenCell 过滤内部便签、历史轮转、汇总与截断提示', () => {
  assert.equal(isEverydayHiddenCell({ id: 'h1', role: 'history', title: '轮转', summary: '', status: 'done' }), true);
  assert.equal(isEverydayHiddenCell({ id: 's1', role: 'summary', durationMs: 1000, usage: null }), true);
  assert.equal(isEverydayHiddenCell({ id: 'n1:truncated', role: 'notice', title: '提示', summary: '截断', tone: 'default' }), true);
  assert.equal(isEverydayHiddenCell({ id: 'n2', role: 'notice', title: '上下文轮转 · 窗口 #5', summary: '归档', tone: 'default' }), true);
  assert.equal(isEverydayHiddenCell({
    id: 't1', role: 'tool', toolKind: 'notes', toolName: 'notes_write_file', intent: 'checkpoint.md',
    command: '', arguments: '{}', status: 'completed', summary: '', output: '', durationMs: 10,
    startedAtMs: null, exitCode: 0,
  }), true);
  assert.equal(isEverydayHiddenCell({
    id: 't2', role: 'tool', toolKind: 'builtin', toolName: 'get_context_remaining', intent: '剩余上下文',
    command: '', arguments: '{}', status: 'completed', summary: '', output: '', durationMs: 5,
    startedAtMs: null, exitCode: 0,
  }), true);
  assert.equal(isEverydayHiddenCell({
    id: 't3', role: 'tool', toolKind: 'read_file', toolName: 'read_file', intent: '读取 README.md',
    command: '', arguments: '{"path":"e:/repo/README.md"}', status: 'completed', summary: '', output: '', durationMs: 10,
    startedAtMs: null, exitCode: 0,
  }), false);
});

test('projectEverydayProcessGroup 聚合重复步骤、去路径、软化自愈失败并隐藏英文思考碎片', () => {
  const cells = [
    { id: 'r1', role: 'reasoning', text: 'Let me check the file first.', done: true, durationMs: 500 },
    {
      id: 't1', role: 'tool', toolKind: 'search', toolName: 'search', intent: 'search foo',
      command: '', arguments: '{}', status: 'completed', summary: '', output: '', durationMs: 400,
      startedAtMs: null, exitCode: 0,
    },
    {
      id: 't2', role: 'tool', toolKind: 'search', toolName: 'search', intent: 'search bar',
      command: '', arguments: '{}', status: 'completed', summary: '', output: '', durationMs: 400,
      startedAtMs: null, exitCode: 0,
    },
    {
      id: 't3', role: 'tool', toolKind: 'read_file', toolName: 'read_file', intent: 'read',
      command: '', arguments: '{"path":"workspace/project/report.md"}', status: 'completed', summary: '', output: '', durationMs: 200,
      startedAtMs: null, exitCode: 0,
    },
    {
      id: 't4', role: 'tool', toolKind: 'shell', toolName: 'shell', intent: '确认APK构建完成与哈希',
      command: '', arguments: '{}', status: 'failed', summary: '', output: '', durationMs: 800,
      startedAtMs: null, exitCode: 1,
    },
  ];

  const okProjection = projectEverydayProcessGroup(cells, true);
  assert.equal(okProjection.visible, true);
  assert.equal(okProjection.running, false);
  assert.equal(okProjection.stepCount, 4);
  assert.equal(okProjection.steps.length, 3);
  assert.equal(okProjection.steps[0].label, '检索了相关内容');
  assert.equal(okProjection.steps[0].activeLabel, '正在检索相关内容');
  assert.equal(okProjection.steps[0].count, 2);
  assert.equal(okProjection.steps[1].label, '查阅了 report.md');
  assert.equal(okProjection.steps[2].label, '运行了命令');
  assert.equal(okProjection.steps[2].detail, '确认APK构建完成与哈希');
  assert.equal(okProjection.steps[2].tone, 'muted');
  assert.equal(okProjection.steps[2].note, '未成功');
  assert.equal(okProjection.headline, '已完成：检索了 2 次内容 · 运行了 1 次命令');

  const failProjection = projectEverydayProcessGroup(cells, false);
  assert.equal(failProjection.steps[2].tone, 'danger');
  assert.equal(failProjection.steps[2].note, '未完成');
});

function everydayToolCell({
  id,
  kind = 'shell',
  name = 'shell_command',
  intent = '',
  args = '{}',
  status = 'completed',
  exitCode = 0,
}) {
  return {
    id,
    role: 'tool',
    toolKind: kind,
    toolName: name,
    intent,
    command: '',
    arguments: args,
    status,
    summary: '',
    output: '',
    durationMs: 10,
    startedAtMs: null,
    exitCode,
  };
}

test('everydayToolAction 输出固定主文案、进行态与原始 intent 副文案', () => {
  const shell = everydayToolAction('shell', 'shell_command', '检查定向编译是否有告警', '{}');
  assert.equal(shell.label, '运行了命令');
  assert.equal(shell.activeLabel, '正在运行命令');
  assert.equal(shell.detail, '检查定向编译是否有告警');
  assert.equal(shell.category, 'command');

  const jobOut = everydayToolAction('job', 'job_output', '', '{}');
  assert.equal(jobOut.label, '查看了后台任务');
  assert.equal(jobOut.activeLabel, '正在查看后台任务');
  assert.equal(jobOut.detail, null);
  assert.equal(jobOut.category, 'background');

  const jobKill = everydayToolAction('job', 'job_kill', '', '{}');
  assert.equal(jobKill.label, '停止了后台任务');

  const stdin = everydayToolAction('shell', 'write_stdin', '', '{}');
  assert.equal(stdin.label, '等待了命令输出');
  assert.equal(stdin.activeLabel, '正在等待命令输出');

  const search = everydayToolAction('search', 'search', '搜索 foo', '{}');
  assert.equal(search.label, '检索了相关内容');
  assert.equal(search.activeLabel, '正在检索相关内容');
  assert.equal(search.detail, null);

  const skill = everydayToolAction('invoke_skill', 'invoke_skill', '', '{"skill_name":"operate-yino"}');
  assert.equal(skill.label, '调用了技能「operate-yino」');
  assert.equal(skill.activeLabel, '正在调用技能「operate-yino」');

  const mcp = everydayToolAction('mcp', 'mcp__serv__query', '查询日志', '{}');
  assert.equal(mcp.label, '调用了外部服务');
  assert.equal(mcp.detail, '查询日志');

  const web = everydayToolAction('', 'web_search', '搜索资料', '{}');
  assert.equal(web.label, '搜索了网上资料');
  assert.equal(web.detail, '搜索资料');

  const unknown = everydayToolAction('', 'custom_tool', '做点事', '{}');
  assert.equal(unknown.label, '调用了 custom_tool');
  assert.equal(unknown.detail, '做点事');
});

test('projectEverydayProcessGroup 跨相邻合并重复步骤，但不合并不同 intent 的命令', () => {
  const cells = [
    everydayToolCell({
      id: 'r1', kind: 'read_file', name: 'read_file', args: '{"path":"src/a.md"}',
    }),
    everydayToolCell({ id: 's1', intent: '第一件事' }),
    everydayToolCell({ id: 'j1', kind: 'job', name: 'job_output' }),
    everydayToolCell({ id: 'j2', kind: 'job', name: 'job_output' }),
    everydayToolCell({
      id: 'r2', kind: 'read_file', name: 'read_file', args: '{"path":"src/a.md"}',
    }),
    everydayToolCell({ id: 's2', intent: '第二件事' }),
  ];
  const projection = projectEverydayProcessGroup(cells, true);
  assert.equal(projection.steps[0].label, '查阅了 a.md');
  assert.equal(projection.steps[0].count, 2, '隔开的同文件查阅合并成一行');
  const shells = projection.steps.filter((step) => step.label === '运行了命令');
  assert.equal(shells.length, 2, '不同 intent 的命令不互相吞并');
  assert.deepEqual(shells.map((step) => step.detail), ['第一件事', '第二件事']);
  const jobs = projection.steps.find((step) => step.label === '查看了后台任务');
  assert.equal(jobs.count, 2);
  assert.equal(jobs.activeLabel, '正在查看后台任务');
});

test('projectEverydayProcessGroup 去重已被编辑工具覆盖的 fileChange', () => {
  const cells = [
    everydayToolCell({
      id: 'e1', kind: 'edit', name: 'edit', args: '{"path":"src/a.ts"}',
    }),
    {
      id: 'fc1', role: 'fileChange', path: 'src/a.ts', changeType: 'update',
      added: 1, removed: 0, diff: '',
    },
    {
      id: 'fc2', role: 'fileChange', path: 'src/b.ts', changeType: 'update',
      added: 1, removed: 0, diff: '',
    },
    {
      id: 'fc3', role: 'fileChange', path: 'src/b.ts', changeType: 'update',
      added: 1, removed: 0, diff: '',
    },
  ];
  const projection = projectEverydayProcessGroup(cells, true);
  assert.deepEqual(projection.steps.map((step) => step.label), ['修改了 a.ts', '更新了 b.ts']);
});

test('EverydayProcessGroup 最新一轮步骤超过 10 步时收起更早步骤并复用同款收起行', () => {
  const cells = Array.from({ length: 12 }, (_, index) => {
    const suffix = String(index + 1).padStart(2, '0');
    return everydayToolCell({
      id: `r${index + 1}`,
      kind: 'read_file',
      name: 'read_file',
      args: JSON.stringify({ path: `f${suffix}.md` }),
    });
  });
  const liveHtml = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, { cells, turnSettledOk: true, live: true }),
  );
  assert.match(liveHtml, /更早的 2 行过程已收起/);
  assert.match(liveHtml, /aria-expanded="false"/);
  assert.equal((liveHtml.match(/<li/g) ?? []).length, 10);
  assert.doesNotMatch(liveHtml, /查阅了 f01\.md/);
  assert.match(liveHtml, /查阅了 f12\.md/);

  const tenHtml = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, {
      cells: cells.slice(0, 10), turnSettledOk: true, live: true,
    }),
  );
  assert.doesNotMatch(tenHtml, /更早的/);
  assert.equal((tenHtml.match(/<li/g) ?? []).length, 10);

  const flatHtml = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, {
      cells, turnSettledOk: true, live: false, flat: true,
    }),
  );
  assert.doesNotMatch(flatHtml, /已收起/);
  assert.equal((flatHtml.match(/<li/g) ?? []).length, 12);
});

test('EverydayProcessGroup 渲染主副文案、次数与失败提示', () => {
  const cells = [
    everydayToolCell({ id: 's1', intent: '检查定向编译是否有告警' }),
    everydayToolCell({ id: 's2', intent: '检查定向编译是否有告警' }),
    everydayToolCell({ id: 'r1', kind: 'read_file', name: 'read_file', args: '{"path":"a.md"}' }),
    everydayToolCell({ id: 's3', intent: '确认门禁编译仍在推进', status: 'failed', exitCode: 1 }),
  ];
  const html = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, { cells, turnSettledOk: true, live: true }),
  );
  assert.match(html, /已完成：运行了 3 次命令 · 查阅了 1 次文件/);
  assert.match(html, /运行了命令/);
  assert.match(html, /检查定向编译是否有告警/);
  assert.match(html, /（2 次）/);
  assert.match(html, /未成功/);
  assert.doesNotMatch(html, /已自动重试/);
  assert.match(html, /查阅了 a\.md/);
});

test('everydayFriendlyFoldedSummary 将工程摘要转为日常中文表述', () => {
  assert.equal(
    everydayFriendlyFoldedSummary('执行了命令，已读取文件，已写入文件'),
    '完成了本地操作，查阅了文件，更新了文件',
  );
  assert.equal(everydayFriendlyFoldedSummary('过程'), '已完成处理');
  assert.equal(everydayFriendlyFoldedSummary(''), '已完成处理');
});

test('per-session listener isolation: 临时切换会话 A 不唤醒会话 B 订阅者', () => {
  resetPresentationModeStoreForTest('everyday');
  let hitsA = 0;
  let hitsB = 0;
  const offA = subscribeSessionPresentationMode('ws:a', () => { hitsA += 1; });
  const offB = subscribeSessionPresentationMode('ws:b', () => { hitsB += 1; });

  setSessionPresentationMode('ws:a', 'engineering');
  assert.equal(hitsA, 1);
  assert.equal(hitsB, 0);

  setSessionPresentationMode('ws:a', null);
  assert.equal(hitsA, 2);
  assert.equal(hitsB, 0);

  offA();
  offB();
});

test('isEverydayHiddenCell 隐藏预算、轮转与服务端收口提示，保留真实故障与中断提示', () => {
  assert.equal(isEverydayHiddenCell({ id: 'ev:budget', role: 'notice', title: 'Token 预算', summary: 's', tone: 'info' }), true);
  assert.equal(isEverydayHiddenCell({ id: 'ev:rollover', role: 'notice', title: '上下文轮转', summary: 's', tone: 'info' }), true);
  assert.equal(isEverydayHiddenCell({ id: 'turn-server-settled:t1', role: 'notice', title: '已由服务端收口', summary: 's', tone: 'info' }), true);
  assert.equal(isEverydayHiddenCell({ id: 'submit-failed:t1', role: 'notice', title: '发送失败', summary: 's', tone: 'danger' }), false);
  assert.equal(isEverydayHiddenCell({ id: 'turn-uncertain:t1', role: 'notice', title: '结果不确定', summary: 's', tone: 'danger' }), false);
  assert.equal(isEverydayHiddenCell({ id: 'turn-interrupted:t1', role: 'notice', title: '已中断', summary: 's', tone: 'info' }), false);
});

test('resolveDockCellsPlan 在日常办公模式下把 diff 单元显示为「文件」并隐藏增删行统计', () => {
  const plan = resolveDockCellsPlan({
    plan: { title: '计划', steps: [{ step: '步骤一', status: 'in_progress' }] },
    diff: {
      turnId: 't1',
      turnNumber: 1,
      files: [{ path: 'src/a.ts', movePath: null, changeType: 'update', added: 12, removed: 4, diff: '' }],
    },
    notifications: [],
    presentationMode: 'everyday',
  });
  assert.equal(plan.mode, 'grouped');
  const diffEntry = plan.entries.find((e) => e.key === 'diff');
  assert.equal(diffEntry?.label, '文件');
  assert.equal(diffEntry?.meta, '1 个文件');
  assert.equal(plan.summaryText.includes('文件 1 个'), true);
  assert.equal(plan.summaryText.includes('+12'), false);
});

test('workingStatusPrimary 与 deriveTurnProgress 在日常办公模式下屏蔽内部工具、路由与命令行', () => {
  const housekeepingTurn = {
    id: 't1',
    status: 'streaming',
    folded: false,
    providerRoute: 'deepseek/deepseek-v4.1-flash',
    activity: 'deepseek/deepseek-v4.1-flash 生成中',
    activityPhase: '生成中',
    startedAtMs: 1000,
    elapsedMs: 1500,
    providerFrameAtMs: 2000,
    changes: null,
    cells: [
      {
        id: 'c1', role: 'tool', toolKind: 'notes', toolName: 'notes_write_file',
        intent: 'checkpoint.md', command: '', arguments: '{}', status: 'running',
        summary: '', output: '', durationMs: null, startedAtMs: 1000, exitCode: null,
      },
    ],
  };
  assert.equal(workingStatusPrimary(housekeepingTurn, false, 3, true, true), '正在整理思路…');

  const waitingTurn = {
    ...housekeepingTurn,
    activityPhase: null,
    elapsedMs: 29_000,
    cells: [],
  };
  assert.equal(workingStatusPrimary(waitingTurn, false, 3, true, true), '正在等待响应…');

  const stalledTurn = {
    ...housekeepingTurn,
    activityPhase: '已连接',
    startedAtMs: 1_000,
    elapsedMs: 40_000,
    providerFrameAtMs: 1_000,
    cells: [],
  };
  assert.equal(workingStatusPrimary(stalledTurn, false, 3, true, true), '响应较慢…');

  const orbHousekeeping = deriveTurnProgress({
    sessionId: 's1',
    turns: [housekeepingTurn],
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    presentationMode: 'everyday',
  });
  assert.equal(orbHousekeeping.stageKind, 'thinking');
  assert.equal(orbHousekeeping.stage, '正在整理思路');
  assert.equal(orbHousekeeping.detail, null);

  const shellTurn = {
    ...housekeepingTurn,
    cells: [
      {
        id: 'c2', role: 'tool', toolKind: 'shell', toolName: 'shell',
        intent: '', command: 'rm -rf /secret/path', arguments: '{}', status: 'running',
        summary: '', output: '', durationMs: null, startedAtMs: 1000, exitCode: null,
      },
    ],
  };
  const orbShell = deriveTurnProgress({
    sessionId: 's1',
    turns: [shellTurn],
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    presentationMode: 'everyday',
  });
  assert.equal(orbShell.stage, '正在处理');
  assert.equal(orbShell.detail?.includes('rm -rf'), false);
});

test('EverydayProcessGroup 运行中仅渲染 1 个转圈图标，不与 DisclosureRow 重复', () => {
  const html = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, {
      turnSettledOk: true,
      cells: [
        {
          id: 't-run',
          role: 'tool',
          toolKind: 'shell',
          toolName: 'shell',
          intent: '正在补查主题撞车',
          command: '',
          arguments: '{}',
          status: 'running',
          summary: '',
          output: '',
          durationMs: 1200,
          startedAtMs: 1000,
          exitCode: null,
        },
      ],
    }),
  );
  const spinnerMatches = html.match(/state-spinner/g) ?? [];
  assert.equal(spinnerMatches.length, 1);
  assert.match(html, /进行中/);
});

test('TranscriptCellView 在日常办公与软件工程模式下均隐藏过程中的 plan 单元', () => {
  const planCell = {
    id: 'plan:1',
    role: 'plan',
    title: '任务计划',
    steps: [
      { step: '第一步', status: 'in_progress' },
      { step: '第二步', status: 'pending' },
    ],
  };
  assert.equal(
    renderToStaticMarkup(
      React.createElement(TranscriptCellView, { cell: planCell, everyday: true }),
    ),
    '',
  );
  assert.equal(
    renderToStaticMarkup(
      React.createElement(TranscriptCellView, { cell: planCell, everyday: false }),
    ),
    '',
  );
});

test('ConversationHeader 仅在日常办公模式且非首屏时显示会话标题', () => {
  const baseProps = {
    working: false,
    animationTick: 0,
    model: 'deepseek-v4.1-flash',
    reasoningEffort: null,
    inSession: true,
    contextSnapshot: null,
    sessionCumulative: null,
    firstTokenAvgMs: null,
    generationTpsX10: null,
    lspActiveCount: 0,
  };
  const everydayHtml = renderToStaticMarkup(
    React.createElement(ConversationHeader, {
      ...baseProps,
      presentationMode: 'everyday',
      sessionTitle: '彩虹色的花故事绘本',
    }),
  );
  assert.match(everydayHtml, /data-everyday-session-title/);
  assert.match(everydayHtml, /彩虹色的花故事绘本/);

  const engineeringHtml = renderToStaticMarkup(
    React.createElement(ConversationHeader, {
      ...baseProps,
      presentationMode: 'engineering',
      sessionTitle: '彩虹色的花故事绘本',
    }),
  );
  assert.doesNotMatch(engineeringHtml, /data-everyday-session-title/);

  const heroHtml = renderToStaticMarkup(
    React.createElement(ConversationHeader, {
      ...baseProps,
      presentationMode: 'everyday',
      sessionTitle: null,
    }),
  );
  assert.doesNotMatch(heroHtml, /data-everyday-session-title/);
});

test('EverydayProcessGroup 最新一轮默认展开步骤，历史轮与纯思考全程默认折叠', () => {
  const stepCells = [
    {
      id: 't-step',
      role: 'tool',
      toolKind: 'read_file',
      toolName: 'read_file',
      intent: '读取文件',
      command: '',
      arguments: '{"path":"workspace/report.md"}',
      status: 'completed',
      summary: '',
      output: '',
      durationMs: 300,
      startedAtMs: 1000,
      exitCode: 0,
    },
  ];
  const liveStepsHtml = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, {
      cells: stepCells,
      turnSettledOk: true,
      live: true,
    }),
  );
  assert.match(liveStepsHtml, /aria-expanded="true"/);
  assert.match(liveStepsHtml, /<ul/);
  assert.match(liveStepsHtml, /查阅了 report\.md/);

  const historyStepsHtml = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, {
      cells: stepCells,
      turnSettledOk: true,
      live: false,
    }),
  );
  assert.match(historyStepsHtml, /aria-expanded="false"/);
  assert.doesNotMatch(historyStepsHtml, /<ul/);

  const liveDoneReasoningHtml = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, {
      cells: [{ id: 'r-done', role: 'reasoning', text: '思考内容', done: true, durationMs: 500 }],
      turnSettledOk: true,
      live: true,
    }),
  );
  assert.match(liveDoneReasoningHtml, /aria-expanded="false"/);

  const liveRunningReasoningHtml = renderToStaticMarkup(
    React.createElement(EverydayProcessGroup, {
      cells: [{ id: 'r-run', role: 'reasoning', text: '正在分析', done: false, durationMs: null }],
      turnSettledOk: true,
      live: true,
    }),
  );
  assert.match(liveRunningReasoningHtml, /aria-expanded="false"/);
  assert.doesNotMatch(liveRunningReasoningHtml, /正在分析/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AssistantStatusBubble } from '../src/island/AssistantStatusBubble.tsx';
import { resolveTuckSide, shouldTuckAssistant } from '../src/island/assistantTuckModel.ts';
import {
  computeAdaptiveVadThresholds,
  formatWakeWordsText,
  matchWakeWord,
  parseWakeWordsText,
} from '../../../../packages/yino-ui-core/src/speech/wakeWord.ts';
import {
  EMPTY_ISLAND_SYNC_STATE,
  deriveAssistantBubble,
  derivePillStatusLine,
  formatIslandFileTooLarge,
  mergeStagedFiles,
  pickWorkspaceSessionTarget,
  resolveActiveIslandTarget,
} from '../src/island/islandModel.ts';
import {
  applyFrameToMicroTurn,
  windowMicroTurns,
} from '../src/island/microChatModel.ts';
import { deriveTurnProgress } from '../../../../packages/yino-ui-core/src/conversation/turnProgress.ts';
import {
  ISLAND_SOUND_OPTIONS,
  normalizeIslandSound,
  playIslandCue,
  resetIslandCueAudioForTest,
} from '../../../../packages/yino-ui-core/src/speech/islandCueAudio.ts';
import { sameWorkspacesSnapshot } from '../../../../packages/yino-ui-core/src/useWorkspacesFeed.ts';
import { SETTINGS_SECTIONS } from '../../../../packages/yino-ui-core/src/components/settings/settingsSections.ts';
import {
  COMPOSER_SNIP_SHORTCUT_TOKENS,
  ORB_CALL_SHORTCUT_TOKENS,
  ORB_SNIP_SHORTCUT_TOKENS,
  formatShortcutKeys,
  formatShortcutLabel,
  quickShortcutPresetLabel,
} from '../../../../packages/yino-ui-core/src/platformShortcuts.ts';
import { getShortcutGroups } from '../src/shortcuts.ts';
import { resolveDownloadTarget } from '../../../../packages/yino-ui-core/src/components/conversation/mediaDownload.ts';

test('SETTINGS_SECTIONS includes dedicated companion section named 悬浮球 before system', () => {
  const ids = SETTINGS_SECTIONS.map((item) => item.id);
  const usageIdx = ids.indexOf('usage');
  const companionIdx = ids.indexOf('companion');
  const systemIdx = ids.indexOf('system');
  assert.ok(companionIdx >= 0, '必须包含 companion 分区');
  assert.equal(companionIdx, usageIdx + 1, 'companion 应紧跟 usage 之后');
  assert.equal(systemIdx, companionIdx + 1, 'system 应紧跟 companion 之后');
  assert.equal(SETTINGS_SECTIONS[companionIdx]?.label, '悬浮球');
  assert.equal(ids.includes('soul'), false, '不应再包含静态人设 soul 分区');
  assert.ok(ids.includes('agents'), '应保留 agents 行为准则分区');
});

test('microChatModel reduces streaming frames without tool pills and windows turns to max 3', () => {
  let turn = {
    interactionId: 'i1',
    userText: '',
    userAttachments: [],
    assistantText: '',
    streaming: true,
    activeToolCount: 0,
    startedAtMs: null,
    workingStage: '准备中',
    providerRoute: null,
    model: null,
  };
  turn = applyFrameToMicroTurn(
    turn,
    'wire_event',
    JSON.stringify({ kind: { type: 'providerStatus', payload: { phase: 'connecting', model: 'demo-model' } } }),
  );
  assert.equal(turn.workingStage, '连接模型中');
  turn = applyFrameToMicroTurn(
    turn,
    'wire_event',
    JSON.stringify({ kind: { type: 'reasoningDelta', payload: { content: '分析' } } }),
  );
  assert.equal(turn.workingStage, '思考中');
  turn = applyFrameToMicroTurn(
    turn,
    'wire_event',
    JSON.stringify({ kind: { type: 'userMessage', payload: { content: '你好' } } }),
  );
  turn = applyFrameToMicroTurn(
    turn,
    'wire_event',
    JSON.stringify({ kind: { type: 'toolCall', payload: { toolCallId: 'c1', toolName: 'read_file' } } }),
  );
  assert.equal('tools' in turn, false);
  assert.equal(turn.workingStage, '调用工具中');
  assert.equal(turn.activeToolCount, 1);
  turn = applyFrameToMicroTurn(
    turn,
    'wire_event',
    JSON.stringify({ kind: { type: 'toolResult', payload: { toolCallId: 'c1', status: 'ok' } } }),
  );
  assert.equal(turn.workingStage, '思考中');
  assert.equal(turn.activeToolCount, 0);
  turn = applyFrameToMicroTurn(
    turn,
    'wire_event',
    JSON.stringify({ kind: { type: 'assistantMessage', payload: { content: '已收到', delta: true } } }),
  );
  turn = applyFrameToMicroTurn(
    turn,
    'wire_event',
    JSON.stringify({ kind: { type: 'assistantMessage', payload: { content: '，正在处理', delta: true } } }),
  );
  assert.equal(turn.assistantText, '已收到，正在处理');
  assert.equal(turn.workingStage, '正在回复');
  turn = applyFrameToMicroTurn(
    turn,
    'turn_completed',
    JSON.stringify({ response: '已收到并完成', generation: { model: 'demo-model' } }),
  );
  assert.equal(turn.userText, '你好');
  assert.equal(turn.assistantText, '已收到并完成');
  assert.equal(turn.model, 'demo-model');
  assert.equal(turn.streaming, false);
  assert.equal(turn.workingStage, null);
  assert.equal(turn.activeToolCount, 0);

  const many = [1, 2, 3, 4, 5].map((n) => ({
    interactionId: `i${n}`,
    userText: `u${n}`,
    userAttachments: [],
    assistantText: `a${n}`,
    streaming: false,
    activeToolCount: 0,
    startedAtMs: null,
    workingStage: null,
    providerRoute: null,
    model: null,
  }));
  const windowed = windowMicroTurns(many);
  assert.deepEqual(
    windowed.map((t) => t.interactionId),
    ['i3', 'i4', 'i5'],
  );
});

test('platformShortcuts and getShortcutGroups format macOS and Windows/Linux labels accurately', () => {
  assert.equal(formatShortcutLabel(ORB_CALL_SHORTCUT_TOKENS, true), 'Option + Shift + V');
  assert.equal(formatShortcutLabel(ORB_CALL_SHORTCUT_TOKENS, false), 'Alt + Shift + V');
  assert.equal(formatShortcutLabel(ORB_SNIP_SHORTCUT_TOKENS, true), 'Option + Shift + A');
  assert.equal(formatShortcutLabel(COMPOSER_SNIP_SHORTCUT_TOKENS, true), 'Cmd + Alt + A'.replace('Alt', 'Option'));
  assert.deepEqual(formatShortcutKeys(['Ctrl', 'Alt', 'Space'], true), ['Control', 'Option', 'Space']);
  assert.equal(quickShortcutPresetLabel('alt-shift-space', true), 'Option + Shift + Space');
  assert.equal(quickShortcutPresetLabel('off', false), '关闭');

  const macGroups = getShortcutGroups({ mac: true, quickShortcut: 'alt-shift-space' });
  const winGroups = getShortcutGroups({ mac: false, quickShortcut: 'alt-shift-space' });
  const macOrb = macGroups.find((group) => group.id === 'orb');
  const winOrb = winGroups.find((group) => group.id === 'orb');
  assert.ok(macOrb && winOrb);
  assert.deepEqual(macOrb.entries.find((e) => e.id === 'orb-chat')?.keys, ['Option', 'Shift', 'Space']);
  assert.deepEqual(winOrb.entries.find((e) => e.id === 'orb-chat')?.keys, ['Alt', 'Shift', 'Space']);
  assert.deepEqual(
    macGroups.find((g) => g.id === 'composer')?.entries.find((e) => e.id === 'redo')?.keys,
    ['Cmd', 'Shift', 'Z'],
  );
  assert.deepEqual(
    winGroups.find((g) => g.id === 'composer')?.entries.find((e) => e.id === 'redo')?.keys,
    ['Ctrl', 'Y'],
  );
});

test('resolveDownloadTarget keeps source path and prefers readable alt without losing extension', () => {
  const target = resolveDownloadTarget(
    'cover_vertical_hd.jpg',
    ['C:\\media\\cover_vertical_hd.jpg'],
    '竖封面',
  );
  assert.deepEqual(target, {
    source: 'C:\\media\\cover_vertical_hd.jpg',
    fileName: '竖封面.jpg'.replace('.jpg', ''),
  });
  const videoTarget = resolveDownloadTarget('https://example.com/demo/ep10.mp4?token=1', [], '');
  assert.deepEqual(videoTarget, {
    source: 'https://example.com/demo/ep10.mp4?token=1',
    fileName: 'ep10.mp4',
  });
});

test('assistantTuckModel resolves tuck side and edge auto-hide conditions', () => {
  assert.equal(resolveTuckSide(9800), 'right');
  assert.equal(resolveTuckSide(1200), 'left');
  assert.equal(resolveTuckSide(null), 'right');

  const tuckBase = {
    expanded: false,
    hasAlert: false,
    hovered: false,
    dragOver: false,
    dragging: false,
    voiceActive: false,
    mainFocused: false,
    autoSleep: false,
    working: false,
    hasPendingQuestion: false,
  };
  assert.equal(shouldTuckAssistant(tuckBase), false);
  assert.equal(shouldTuckAssistant({ ...tuckBase, mainFocused: true }), true);
  assert.equal(shouldTuckAssistant({ ...tuckBase, mainFocused: true, hovered: true }), false);
  assert.equal(shouldTuckAssistant({ ...tuckBase, mainFocused: true, voiceActive: true }), false);
  assert.equal(shouldTuckAssistant({ ...tuckBase, autoSleep: true }), true);
  assert.equal(shouldTuckAssistant({ ...tuckBase, autoSleep: true, working: true }), false);
  assert.equal(shouldTuckAssistant({ ...tuckBase, autoSleep: true, hasPendingQuestion: true }), false);
});

test('wake word line parser and matcher normalize multiline input and Chinese punctuation', () => {
  const words = parseWakeWordsText('  Yino \r\n\n 你好 Yino \n hey yino \n HEY YINO \n');
  assert.deepEqual(words, ['Yino', '你好 Yino', 'hey yino']);
  assert.equal(formatWakeWordsText(words), 'Yino\n你好 Yino\nhey yino');

  assert.equal(matchWakeWord('Yino，帮我看下日志', words), 'Yino');
  assert.equal(matchWakeWord('  Hey, Yino!  ', ['hey yino']), 'hey yino');
  assert.equal(matchWakeWord('你好，Yino。', ['你好,Yino']), '你好,Yino');
  assert.equal(matchWakeWord('今天天气不错', words), null);

  const quiet = computeAdaptiveVadThresholds(0.01);
  assert.equal(quiet.startLevel, 0.065);
  assert.ok(quiet.holdLevel < quiet.startLevel);

  const noisy = computeAdaptiveVadThresholds(0.05);
  assert.ok(noisy.startLevel > quiet.startLevel, '环境底噪升高时门限应自适应抬升');
  assert.ok(noisy.startLevel <= 0.16, '自适应门限不得超过上限');
});

test('resolveActiveIslandTarget prevents cross-workspace session mismatch', () => {
  const fallback = {
    workspaceId: 'ws-a',
    sessionId: 'sess-a1',
    destination: 'dest-a1',
  };

  // 主窗已选完整会话时直接取主窗，不混入旧兜底。
  assert.deepEqual(
    resolveActiveIslandTarget(
      { workspaceId: 'ws-b', sessionId: 'sess-b1', destination: 'dest-b1' },
      fallback,
    ),
    { workspaceId: 'ws-b', sessionId: 'sess-b1', destination: 'dest-b1' },
  );

  // 主窗切到工作区 B 首屏（sessionId 为 null）时绝不复用工作区 A 的旧兜底会话。
  assert.equal(
    resolveActiveIslandTarget(
      { workspaceId: 'ws-b', sessionId: null, destination: null },
      fallback,
    ),
    null,
  );

  // 同工作区首屏或尚未同步工作区时安全复用兼容兜底。
  assert.deepEqual(
    resolveActiveIslandTarget(
      { workspaceId: 'ws-a', sessionId: null, destination: null },
      fallback,
    ),
    fallback,
  );
  assert.deepEqual(
    resolveActiveIslandTarget(
      { workspaceId: null, sessionId: null, destination: null },
      fallback,
    ),
    fallback,
  );
});

test('pickWorkspaceSessionTarget reuses existing unarchived session without creating one', () => {
  const ws = [
    {
      id: 'ws-1',
      name: 'yino',
      path: '/repo/yino',
      active: true,
      removable: true,
      sessions: [
        { id: 's-arch', title: '旧', channel: 'desktop', destination: 'd0', audience: '', interaction_count: 1, created_at: 1, updated_at: 1, pinned: false, archived: true, pending: false, draft: false, running: false },
        { id: 's-draft', title: '草稿', channel: 'desktop', destination: 'd1', audience: '', interaction_count: 0, created_at: 2, updated_at: 2, pinned: false, archived: false, pending: true, draft: true, running: false },
        { id: 's-live', title: '正式', channel: 'desktop', destination: 'd2', audience: '', interaction_count: 3, created_at: 3, updated_at: 3, pinned: false, archived: false, pending: false, draft: false, running: false },
      ],
    },
  ];
  const found = pickWorkspaceSessionTarget(ws, null);
  assert.equal(found.workspace?.id, 'ws-1');
  assert.deepEqual(found.existing, {
    workspaceId: 'ws-1',
    sessionId: 's-live',
    destination: 'd2',
  });

  const emptyWs = [{ ...ws[0], sessions: [ws[0].sessions[0], ws[0].sessions[1]] }];
  const missing = pickWorkspaceSessionTarget(emptyWs, 'ws-1');
  assert.equal(missing.workspace?.id, 'ws-1');
  assert.equal(missing.existing, null);
});

test('derivePillStatusLine covers all active call phases', () => {
  const idleSync = { pendingQuestion: null, working: false, workingText: null, gatewayAvailable: true };
  const offWake = { state: 'off', engine: 'none', detail: '' };
  assert.equal(derivePillStatusLine('arming', idleSync, null, offWake), '正在接通通话…');
  assert.equal(derivePillStatusLine('thinking', idleSync, null, offWake), '语音思考中…');
  assert.equal(derivePillStatusLine('interrupted', idleSync, null, offWake), '已打断，请继续');
  assert.equal(
    derivePillStatusLine('idle', idleSync, null, { state: 'listening', engine: 'vad-gateway', detail: '监听中' }),
    '随时待命',
  );
  assert.match(formatIslandFileTooLarge('big.mp4'), /64 MiB/);
  assert.deepEqual(
    mergeStagedFiles(
      [{ name: 'a.txt', path: '/tmp/a.txt' }],
      [
        { name: 'a.txt', path: '/tmp/a.txt' },
        { name: 'b.txt', path: '/tmp/b.txt' },
      ],
    ),
    [
      { name: 'a.txt', path: '/tmp/a.txt' },
      { name: 'b.txt', path: '/tmp/b.txt' },
    ],
  );
});

test('sameWorkspacesSnapshot avoids spurious re-renders on identical 15s poll snapshots', () => {
  const makeList = (running) => [
    {
      id: 'ws-1',
      name: 'yino',
      path: '/repo/yino',
      active: true,
      removable: true,
      sessions: [
        {
          id: 's-1',
          title: '主会话',
          channel: 'desktop',
          destination: 'd1',
          audience: '',
          interaction_count: 2,
          created_at: 100,
          updated_at: 200,
          pinned: false,
          archived: false,
          pending: false,
          draft: false,
          running,
          pending_question_count: 0,
        },
      ],
    },
  ];
  assert.equal(sameWorkspacesSnapshot(makeList(false), makeList(false)), true);
  assert.equal(sameWorkspacesSnapshot(makeList(false), makeList(true)), false);
});

function installMockAudioContext(initialState = 'running', resumeTransitionsTo = 'running') {
  const prev = globalThis.AudioContext;
  let oscillatorsCreated = 0;
  let noiseSourcesCreated = 0;
  let resumeCalls = 0;

  class MockAudioContext {
    constructor() {
      this.state = initialState;
      this.sampleRate = 48_000;
      this.currentTime = 1.0;
      this.destination = {};
    }
    resume() {
      resumeCalls += 1;
      this.state = resumeTransitionsTo;
      return Promise.resolve();
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        disconnect() {},
      };
    }
    createOscillator() {
      oscillatorsCreated += 1;
      return {
        type: 'sine',
        frequency: {
          setValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        disconnect() {},
        start() {},
        stop() {},
        onended: null,
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: { setValueAtTime() {} },
        Q: { setValueAtTime() {} },
        connect() {},
        disconnect() {},
      };
    }
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: () => data,
      };
    }
    createBufferSource() {
      noiseSourcesCreated += 1;
      return {
        buffer: null,
        connect() {},
        disconnect() {},
        start() {},
        stop() {},
        onended: null,
      };
    }
  }

  globalThis.AudioContext = MockAudioContext;
  return {
    stats: () => ({ oscillatorsCreated, noiseSourcesCreated, resumeCalls }),
    restore: () => {
      resetIslandCueAudioForTest();
      globalThis.AudioContext = prev;
    },
  };
}

test('islandCueAudio synthesizes knock/chime/bubble/bell, respects mute, throttle, and suspended fallback', async () => {
  assert.equal(normalizeIslandSound('chime'), 'chime');
  assert.equal(normalizeIslandSound('off'), 'off');
  assert.equal(normalizeIslandSound('unknown'), 'bubble');
  assert.equal(ISLAND_SOUND_OPTIONS.length, 5);
  assert.equal(ISLAND_SOUND_OPTIONS[0].value, 'bubble');

  resetIslandCueAudioForTest();
  const muted = await playIslandCue('off', 'ok');
  assert.deepEqual(muted, { played: false, reason: 'muted' });

  const mock = installMockAudioContext('running', 'running');
  try {
    const knock = await playIslandCue('knock', 'ok', { nowMs: 1_000 });
    assert.deepEqual(knock, { played: true, reason: 'ok' });
    assert.equal(mock.stats().oscillatorsCreated, 2, '轻叩双响调度两段共振音');
    assert.equal(mock.stats().noiseSourcesCreated, 2, '轻叩双响调度两段带通瞬态');

    const throttled = await playIslandCue('chime', 'ok', { nowMs: 1_300 });
    assert.deepEqual(throttled, { played: false, reason: 'throttled' });

    const preview = await playIslandCue('chime', 'danger', { bypassThrottle: true, nowMs: 1_350 });
    assert.deepEqual(preview, { played: true, reason: 'ok' });

    const bubble = await playIslandCue('bubble', 'warning', { nowMs: 2_200 });
    assert.deepEqual(bubble, { played: true, reason: 'ok' });

    const bell = await playIslandCue('bell', 'info', { nowMs: 3_000 });
    assert.deepEqual(bell, { played: true, reason: 'ok' });
  } finally {
    mock.restore();
  }

  const suspended = installMockAudioContext('suspended', 'suspended');
  try {
    const res = await playIslandCue('knock', 'ok', { nowMs: 4_000 });
    assert.deepEqual(res, { played: false, reason: 'suspended' });
    assert.equal(suspended.stats().resumeCalls, 1);
  } finally {
    suspended.restore();
  }
});

test('deriveTurnProgress extracts active tool, reasoning, streaming reply, plan progress, and idle preview', () => {
  const makeTurn = (cells, running = true) => ({
    id: 't-1',
    interactionId: 'i-1',
    status: running ? 'streaming' : 'completed',
    startedAtMs: 1_700_000_000_000,
    elapsedMs: 4_200,
    providerRoute: null,
    activity: null,
    activityPhase: null,
    providerFrameAtMs: null,
    settledAtMs: running ? null : 1_700_000_005_000,
    cells,
  });

  const toolProgress = deriveTurnProgress({
    sessionId: 's-1',
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    turns: [
      makeTurn([
        {
          id: 'p-1',
          role: 'plan',
          title: '计划',
          steps: [
            { step: '步 1', status: 'done' },
            { step: '步 2', status: 'in_progress' },
            { step: '步 3', status: 'pending' },
          ],
        },
        {
          id: 'tool-1',
          role: 'tool',
          toolName: 'shell',
          toolKind: 'command',
          command: 'git status',
          arguments: '',
          intent: '检查当前仓库变更',
          status: 'running',
          summary: '',
          output: '',
          durationMs: null,
          startedAtMs: 100,
          exitCode: null,
          jobId: null,
          jobStatus: null,
          fullOutputAvailable: false,
          filesystemWritePerformed: false,
          editPath: null,
          added: 0,
          removed: 0,
          diff: null,
        },
      ]),
    ],
  });
  assert.equal(toolProgress.stage, '正在执行工具');
  assert.equal(toolProgress.stageKind, 'tool');
  assert.equal(toolProgress.toolLabel, '检查当前仓库变更');
  assert.equal(toolProgress.detail, '检查当前仓库变更');
  assert.equal(toolProgress.canInterrupt, true);

  const connectingProgress = deriveTurnProgress({
    sessionId: 's-1',
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    turns: [{ ...makeTurn([]), activityPhase: 'connecting' }],
  });
  assert.equal(connectingProgress.stage, '正在连接');
  assert.equal(connectingProgress.stageKind, 'connecting');

  const cnRetryProgress = deriveTurnProgress({
    sessionId: 's-1',
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    turns: [{ ...makeTurn([]), activityPhase: '传输重试（第 2 次）' }],
  });
  assert.equal(cnRetryProgress.stage, '正在重试');
  assert.equal(cnRetryProgress.stageKind, 'retrying');
  assert.equal(cnRetryProgress.stageDetail, '第 2 次');

  const questionProgress = deriveTurnProgress({
    sessionId: 's-1',
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    turns: [
      makeTurn([
        {
          id: 'tool-q',
          role: 'tool',
          toolName: 'ask_user_question',
          toolKind: 'other',
          command: '',
          arguments: '',
          intent: '',
          status: 'waiting',
          summary: '',
          output: '',
          durationMs: null,
          startedAtMs: 100,
          exitCode: null,
          jobId: null,
          jobStatus: null,
          fullOutputAvailable: false,
          filesystemWritePerformed: false,
          editPath: null,
          added: 0,
          removed: 0,
          diff: null,
        },
      ]),
    ],
  });
  assert.equal(questionProgress.stage, '等待确认中');

  const replyProgress = deriveTurnProgress({
    sessionId: 's-1',
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    turns: [
      makeTurn([
        { id: 'r-1', role: 'reasoning', text: '分析完毕', done: true, durationMs: 500, startedAtMs: 10 },
        { id: 'a-1', role: 'assistant', text: '**结论**：已定位全部根因并完成修复。', streaming: true, atMs: 20 },
      ]),
    ],
  });
  assert.equal(replyProgress.stage, '正在回复');
  assert.equal(replyProgress.detail, '结论：已定位全部根因并完成修复。');

  const idleProgress = deriveTurnProgress({
    sessionId: 's-1',
    working: false,
    loadingHistory: false,
    canInterrupt: true,
    turns: [
      makeTurn(
        [{ id: 'a-1', role: 'assistant', text: '所有测试与门禁已全部通过。', streaming: false, atMs: 30 }],
        false,
      ),
    ],
  });
  assert.equal(idleProgress.working, false);
  assert.equal(idleProgress.lastReplyPreview, '所有测试与门禁已全部通过。');
});

test('deriveTurnProgress ignores finished assistant cell while connecting and deriveAssistantBubble obeys priority', () => {
  const connectingAfterReply = deriveTurnProgress({
    sessionId: 's-1',
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    turns: [
      {
        id: 't1',
        interactionId: 't1',
        status: 'streaming',
        cells: [
          { id: 'a-done', role: 'assistant', text: '上一阶段已完成', streaming: false, atMs: 10 },
        ],
        index: { 'a-done': 0 },
        usage: { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, currentContextTokens: 0, systemPromptTokens: 0, toolDefinitionTokens: 0, conversationTokens: 0 },
        usageFolded: { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, currentContextTokens: 0, systemPromptTokens: 0, toolDefinitionTokens: 0, conversationTokens: 0 },
        usageStream: null,
        startedAtMs: 1,
        elapsedMs: 10,
        firstTokenAvgMs: null,
        generationTpsX10: null,
        decodeMs: null,
        generationOutputTokens: null,
        generationReasoningTokens: null,
        activity: null,
        activityPhase: '正在连接',
        providerRoute: null,
        providerFrameAtMs: null,
        firstEventAtMs: 1,
        lastEventAtMs: 10,
        settledAt: null,
        changes: { files: [], totalAdded: 0, totalRemoved: 0 },
        pendingAttachments: [],
        pendingChannel: null,
        folded: false,
        summary: '',
        keepExpanded: false,
        expanded: false,
      },
    ],
  });
  assert.equal(connectingAfterReply.stageKind, 'connecting');
  assert.equal(connectingAfterReply.stage, '正在连接');

  const baseNotice = { seq: 1, kind: 'turn', tone: 'ok', title: '上一轮已完成', body: '', atMs: 1 };
  assert.equal(deriveAssistantBubble('idle', EMPTY_ISLAND_SYNC_STATE, null), null);
  assert.equal(deriveAssistantBubble('idle', EMPTY_ISLAND_SYNC_STATE, baseNotice)?.indicator, 'dot-ok');
  assert.equal(
    deriveAssistantBubble('idle', { ...EMPTY_ISLAND_SYNC_STATE, runningSessionCount: 2, workingBackgroundTitle: '日志排查' }, baseNotice)?.title,
    '2 个会话运行中',
  );
  const workBubble = deriveAssistantBubble(
    'idle',
    {
      ...EMPTY_ISLAND_SYNC_STATE,
      working: true,
      runningSessionCount: 3,
      workingStageKind: 'tool',
      workingText: '正在执行工具',
      workingDetail: 'sls_execute_sql',
    },
    baseNotice,
  );
  assert.equal(workBubble?.title, '正在执行工具');
  assert.equal(workBubble?.detail, 'sls_execute_sql');
  assert.equal(workBubble?.badge, '+2');
  assert.equal(workBubble?.live, true);
  assert.equal(
    deriveAssistantBubble('speaking', { ...EMPTY_ISLAND_SYNC_STATE, working: true, workingText: '正在执行工具' }, baseNotice)?.title,
    '正在播报',
  );
  assert.equal(
    deriveAssistantBubble(
      'speaking',
      {
        ...EMPTY_ISLAND_SYNC_STATE,
        pendingQuestion: { sessionId: 's1', callId: 'c1', questionId: 'q1', header: '确认部署', question: '继续？', options: [] },
      },
      baseNotice,
    )?.title,
    '等待你的确认',
  );

  const spinnerHtml = renderToStaticMarkup(
    React.createElement(AssistantStatusBubble, {
      bubble: workBubble,
      fanSide: 'left',
      fanOpen: false,
      active: true,
      onActivate: () => {},
      onKeyDown: () => {},
    }),
  );
  assert.match(spinnerHtml, /<svg[^>]*state-spinner/);
  assert.match(spinnerHtml, /pl-\[18px\]/);

  const waveHtml = renderToStaticMarkup(
    React.createElement(AssistantStatusBubble, {
      bubble: { ...workBubble, key: 'w', tone: 'replying', indicator: 'wave', detail: null },
      fanSide: 'left',
      fanOpen: false,
      active: true,
      onActivate: () => {},
      onKeyDown: () => {},
    }),
  );
  assert.match(waveHtml, /working-meter/);
  assert.match(waveHtml, /text-ok-ink/);
});

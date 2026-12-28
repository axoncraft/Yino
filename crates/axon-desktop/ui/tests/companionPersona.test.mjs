import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHeroGreeting,
  ensurePersonaProfileLoaded,
  invalidatePersonaProfileCache,
  personaMonogram,
  pickPersonaAssetFiles,
  timeOfDayGreeting,
} from '../../../../packages/axon-ui-core/src/personaAssets.ts';
import { resolveTuckSide, shouldTuckAssistant } from '../src/island/assistantTuckModel.ts';
import { getHostBridge, registerHostBridge } from '../../../../packages/axon-ui-core/src/hostBridge.ts';
import { nextMouthFrame } from '../../../../packages/axon-ui-core/src/components/persona/LivingPortrait.tsx';
import {
  computeAdaptiveVadThresholds,
  formatWakeWordsText,
  matchWakeWord,
  parseWakeWordsText,
} from '../../../../packages/axon-ui-core/src/speech/wakeWord.ts';
import {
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
import { deriveTurnProgress } from '../../../../packages/axon-ui-core/src/conversation/turnProgress.ts';
import {
  ISLAND_SOUND_OPTIONS,
  normalizeIslandSound,
  playIslandCue,
  resetIslandCueAudioForTest,
} from '../../../../packages/axon-ui-core/src/speech/islandCueAudio.ts';
import { sameWorkspacesSnapshot } from '../../../../packages/axon-ui-core/src/useWorkspacesFeed.ts';
import { SETTINGS_SECTIONS } from '../../../../packages/axon-ui-core/src/components/settings/settingsSections.ts';
import {
  COMPOSER_SNIP_SHORTCUT_TOKENS,
  ORB_CALL_SHORTCUT_TOKENS,
  ORB_SNIP_SHORTCUT_TOKENS,
  formatShortcutKeys,
  formatShortcutLabel,
  quickShortcutPresetLabel,
} from '../../../../packages/axon-ui-core/src/platformShortcuts.ts';
import { getShortcutGroups } from '../src/shortcuts.ts';
import { resolveDownloadTarget } from '../../../../packages/axon-ui-core/src/components/conversation/mediaDownload.ts';

test('SETTINGS_SECTIONS includes dedicated companion section named 悬浮球 before system', () => {
  const ids = SETTINGS_SECTIONS.map((item) => item.id);
  const usageIdx = ids.indexOf('usage');
  const companionIdx = ids.indexOf('companion');
  const systemIdx = ids.indexOf('system');
  assert.ok(companionIdx >= 0, '必须包含 companion 分区');
  assert.equal(companionIdx, usageIdx + 1, 'companion 应紧跟 usage 之后');
  assert.equal(systemIdx, companionIdx + 1, 'system 应紧跟 companion 之后');
  assert.equal(SETTINGS_SECTIONS[companionIdx]?.label, '悬浮球');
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

test('pickPersonaAssetFiles prefers avatar-base and resolves L2 overlays', () => {
  const picked = pickPersonaAssetFiles([
    'art-fullbody.png',
    'art-halfbody.png',
    'avatar-base.webp',
    'overlay-eye-half.webp',
    'overlay-eye-closed.png',
    'overlay-mouth-mid.webp',
    'overlay-mouth-open.webp',
  ]);
  assert.equal(picked.base, 'avatar-base.webp');
  assert.equal(picked.eyeHalf, 'overlay-eye-half.webp');
  assert.equal(picked.eyeClosed, 'overlay-eye-closed.png');
  assert.equal(picked.mouthMid, 'overlay-mouth-mid.webp');
  assert.equal(picked.mouthOpen, 'overlay-mouth-open.webp');
});

test('pickPersonaAssetFiles gracefully falls back to art-halfbody without overlays', () => {
  const picked = pickPersonaAssetFiles(['art-halfbody.png', 'overlay-eye-closed.webp']);
  assert.equal(picked.base, 'art-halfbody.png');
  assert.equal(picked.eyeClosed, 'overlay-eye-closed.webp');
  assert.equal(picked.mouthOpen, null);

  const onlyOverlay = pickPersonaAssetFiles(['overlay-eye-closed.webp']);
  assert.equal(onlyOverlay.base, null);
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

test('greeting and monogram helpers handle named and empty persona gracefully', () => {
  assert.equal(timeOfDayGreeting(new Date(2026, 0, 1, 9, 0)), '早上好');
  assert.equal(timeOfDayGreeting(new Date(2026, 0, 1, 15, 0)), '下午好');
  assert.equal(buildHeroGreeting('先生', new Date(2026, 0, 1, 15, 0)), '下午好，先生。');
  assert.equal(buildHeroGreeting('  ', new Date(2026, 0, 1, 21, 0)), '晚上好。');
  assert.equal(personaMonogram('张知微'), '张');
  assert.equal(personaMonogram(''), 'A');
});

test('nextMouthFrame applies hysteresis to avoid chatter', () => {
  assert.equal(nextMouthFrame('closed', 0.1), 'closed');
  assert.equal(nextMouthFrame('closed', 0.16), 'mid');
  assert.equal(nextMouthFrame('mid', 0.1), 'mid');
  assert.equal(nextMouthFrame('mid', 0.05), 'closed');
  assert.equal(nextMouthFrame('mid', 0.45), 'open');
  assert.equal(nextMouthFrame('open', 0.35), 'open');
  assert.equal(nextMouthFrame('open', 0.2), 'mid');
  assert.equal(nextMouthFrame('open', 0.04), 'closed');
});

test('wake word line parser and matcher normalize multiline input and Chinese punctuation', () => {
  const words = parseWakeWordsText('  知微 \r\n\n 小知 \n hey axon \n HEY AXON \n');
  assert.deepEqual(words, ['知微', '小知', 'hey axon']);
  assert.equal(formatWakeWordsText(words), '知微\n小知\nhey axon');

  assert.equal(matchWakeWord('知微，帮我看下日志', words), '知微');
  assert.equal(matchWakeWord('  Hey, Axon!  ', words), 'hey axon');
  assert.equal(matchWakeWord('你好，知微。', ['你好,知微']), '你好,知微');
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
      name: 'axon',
      path: '/repo/axon',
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
      name: 'axon',
      path: '/repo/axon',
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
  assert.equal(toolProgress.stage, '调用工具中');
  assert.equal(toolProgress.detail, '检查当前仓库变更');
  assert.equal(toolProgress.canInterrupt, true);

  const connectingProgress = deriveTurnProgress({
    sessionId: 's-1',
    working: true,
    loadingHistory: false,
    canInterrupt: true,
    turns: [{ ...makeTurn([]), activityPhase: 'connecting' }],
  });
  assert.equal(connectingProgress.stage, '连接模型中');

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

test('invalidatePersonaProfileCache rejects stale in-flight host fetches after profile switch', async () => {
  const prevBridge = getHostBridge();
  let resolveHostA = null;
  let hostMode = 'A';

  registerHostBridge({
    kind: 'app',
    invoke(command) {
      if (command === 'persona_summary') {
        if (hostMode === 'A') {
          return new Promise((resolve) => {
            resolveHostA = () =>
              resolve({
                soul: {
                  file: 'SOUL.md',
                  ready: true,
                  identity: { name: '主机A助理', address: '甲方', role: '旧主机' },
                },
              });
          });
        }
        return Promise.resolve({
          soul: {
            file: 'SOUL.md',
            ready: true,
            identity: { name: '主机B助理', address: '乙方', role: '新主机' },
          },
        });
      }
      if (command === 'persona_assets') {
        return Promise.resolve({ files: [] });
      }
      return Promise.resolve(null);
    },
  });

  try {
    invalidatePersonaProfileCache({ reset: true });
    const reqA = ensurePersonaProfileLoaded(true);

    // 主机 A 的拉取尚未回来前切到主机 B 并重置缓存。
    hostMode = 'B';
    invalidatePersonaProfileCache({ reset: true });
    const snapB = await ensurePersonaProfileLoaded(true);
    assert.equal(snapB.name, '主机B助理');

    // 主机 A 迟到返回：绝不能覆盖主机 B 的已缓存人格档案。
    resolveHostA?.();
    await reqA;
    const cachedAfterStale = await ensurePersonaProfileLoaded(false);
    assert.equal(cachedAfterStale.name, '主机B助理');
  } finally {
    invalidatePersonaProfileCache({ reset: true });
    registerHostBridge(prevBridge);
  }
});

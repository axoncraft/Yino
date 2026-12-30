import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_USAGE,
  applyFrames,
  deferredQueuedTurnCount,
  lastRunningTurnIndex,
  shouldFold,
  workingStatusPrimary,
} from '../../../../packages/yino-ui-core/src/conversation/transcript/index.ts';
import { projectFrames } from '../../../../packages/yino-ui-core/src/conversation/historyProjection.ts';
import { newestExpandable } from '../../../../packages/yino-ui-core/src/conversation/pagingBounds.ts';
import { visibleStreamTurns } from '../../../../packages/yino-ui-core/src/components/conversation/turnWindow.ts';

function makeTurn(overrides = {}) {
  return {
    id: 't1',
    interactionId: 't1',
    cells: [],
    index: {},
    status: 'streaming',
    usage: { ...EMPTY_USAGE },
    usageFolded: { ...EMPTY_USAGE },
    usageStream: null,
    startedAtMs: 1000,
    elapsedMs: 5000,
    firstTokenAvgMs: null,
    generationTpsX10: null,
    decodeMs: null,
    generationOutputTokens: null,
    generationReasoningTokens: null,
    activity: null,
    activityPhase: '正在连接',
    providerRoute: null,
    providerFrameAtMs: null,
    firstEventAtMs: 1000,
    lastEventAtMs: 6000,
    settledAt: null,
    changes: { files: [], totalAdded: 0, totalRemoved: 0 },
    pendingAttachments: [],
    pendingChannel: null,
    folded: false,
    summary: '',
    keepExpanded: false,
    expanded: false,
    ...overrides,
  };
}

test('queued cron wake-up stays deferred behind active turn and promotes on first wire event', () => {
  const t1 = makeTurn({
    id: 'i1',
    interactionId: 'i1',
    status: 'streaming',
    activityPhase: '生成中',
    cells: [{ id: 'u1', role: 'user', text: '排查线上 OOM', attachments: [] }],
  });

  const projected = projectFrames(
    'i2',
    [
      {
        kind: 'frame',
        subscribeId: 'interaction:i2',
        eventType: 'wire_event',
        cursor: null,
        payloadJson: JSON.stringify({
          schemaVersion: 'yino.wire.v3',
          eventId: 'e-u2',
          correlationId: 'c2',
          interactionId: 'i2',
          session: { sessionId: 's1' },
          sequence: 1,
          recordedAtMs: 7000,
          kind: { type: 'userMessage', payload: { partId: 'u2', content: 'cron 唤醒' } },
        }),
      },
    ],
    undefined,
    undefined,
    null,
    { settled: false, queued: true },
  );
  assert.equal(projected.turn.status, 'queued');
  assert.equal(projected.turn.elapsedMs, null);
  assert.ok(workingStatusPrimary(projected.turn, false, 2, true).includes('排队等待中…'));

  const turns = [t1, projected.turn];
  assert.deepEqual(
    visibleStreamTurns(turns).map((t) => t.id),
    ['i1'],
  );
  assert.equal(lastRunningTurnIndex(turns), 0);
  assert.equal(deferredQueuedTurnCount(turns), 1);
  assert.equal(shouldFold(t1, 0, 1, 999999), false);
  assert.equal(shouldFold(projected.turn, 1, 2, 999999), false);

  const newest = newestExpandable([
    { interactionId: 'i1', status: 'processing', answerText: '' },
    { interactionId: 'i2', status: 'received', answerText: '' },
  ]);
  assert.equal(newest?.interactionId, 'i1');

  const settledT1 = { ...t1, status: 'completed', settledAt: 8000 };
  const afterFinish = [settledT1, projected.turn];
  assert.deepEqual(
    visibleStreamTurns(afterFinish).map((t) => t.id),
    ['i1', 'i2'],
  );
  assert.equal(lastRunningTurnIndex(afterFinish), 1);
  assert.equal(deferredQueuedTurnCount(afterFinish), 0);

  const promotedState = applyFrames(
    {
      turns: [projected.turn],
      connection: 'live',
      failure: null,
      cursor: null,
      lspActiveCount: 0,
      activeTurnCount: 0,
      plan: null,
      jobs: [],
      subagents: [],
      pendingQuestions: {},
      resolvedQuestions: {},
      notifications: [],
      projectionGeneration: 0,
    },
    [
      {
        kind: 'frame',
        subscribeId: 'interaction:i2',
        eventType: 'wire_event',
        cursor: 'c10',
        payloadJson: JSON.stringify({
          schemaVersion: 'yino.wire.v3',
          eventId: 'e-p2',
          correlationId: 'c2',
          interactionId: 'i2',
          session: { sessionId: 's1' },
          sequence: 2,
          recordedAtMs: 9000,
          kind: {
            type: 'providerStatus',
            payload: { phase: 'connecting', provider: 'openai', model: 'gpt-5' },
          },
        }),
      },
    ],
    9000,
  );
  assert.equal(promotedState.turns[0].status, 'streaming');
  assert.equal(promotedState.turns[0].startedAtMs, 9000);
});

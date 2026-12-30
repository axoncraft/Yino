import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHeaderMetricsLayout,
  estimateSegmentWidth,
} from '../../../../packages/yino-ui-core/src/conversation/headerMetricsLayout.ts';

function sampleClusters(overrides = {}) {
  return [
    {
      kind: 'session',
      segments: [
        { kind: 'elapsed', text: '耗时 14.86s', tone: 'default', icon: 'clock' },
        { kind: 'sessionTokens', text: '累计 119K', tone: 'default', icon: 'database' },
        { kind: 'cacheHit', text: '命中率 92.40%', tone: 'default' },
        {
          kind: 'context',
          text: '59.4K/512K',
          tone: overrides.contextTone ?? 'default',
          icon: 'ring',
        },
        { kind: 'remaining', text: '剩余 453K', tone: 'default' },
      ],
    },
    {
      kind: 'performance',
      segments: [
        { kind: 'firstToken', text: '首字 1.3s', tone: 'default', icon: 'clock' },
        { kind: 'generationRate', text: '速率 65.5 tok/s', tone: 'default', icon: 'gauge' },
      ],
    },
    {
      kind: 'aux',
      segments: [{ kind: 'lsp', text: 'LSP 2', tone: 'default', icon: 'lsp' }],
    },
  ];
}

test('空簇返回空结果', () => {
  const result = computeHeaderMetricsLayout([], 400, {
    measureSegment: estimateSegmentWidth,
  });
  assert.deepEqual(result.visibleClusters, []);
  assert.deepEqual(result.hiddenSegments, []);
  assert.equal(result.overflowTone, 'default');
});

test('宽度充足时全部直显且保持原序', () => {
  const clusters = sampleClusters();
  const result = computeHeaderMetricsLayout(clusters, 1600, {
    measureSegment: estimateSegmentWidth,
  });
  assert.equal(result.hiddenSegments.length, 0);
  assert.equal(result.visibleClusters.length, 3);
  assert.equal(result.overflowTone, 'default');
});

test('中等宽度优先收起辅助与性能簇，保留核心上下文与累计', () => {
  const clusters = sampleClusters();
  const result = computeHeaderMetricsLayout(clusters, 480, {
    measureSegment: estimateSegmentWidth,
  });
  assert.ok(result.hiddenSegments.length > 0);
  const visibleKinds = result.visibleClusters.flatMap((c) => c.segments.map((s) => s.kind));
  assert.ok(visibleKinds.includes('context'));
  assert.ok(visibleKinds.includes('sessionTokens'));
  const hiddenKinds = result.hiddenSegments.map((s) => s.kind);
  assert.ok(hiddenKinds.includes('lsp'));
});

test('极窄宽度下若告警色调段被收起，溢出按钮继承告警色调', () => {
  const clusters = sampleClusters({ contextTone: 'warning' });
  const result = computeHeaderMetricsLayout(clusters, 60, {
    measureSegment: estimateSegmentWidth,
  });
  assert.equal(result.overflowTone, 'warning');

  const critical = sampleClusters({ contextTone: 'critical' });
  const criticalResult = computeHeaderMetricsLayout(critical, 60, {
    measureSegment: estimateSegmentWidth,
  });
  assert.equal(criticalResult.overflowTone, 'critical');
});

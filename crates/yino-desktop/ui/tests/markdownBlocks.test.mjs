import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  classifyTableColumns,
  computeTableLayout,
  parseMarkdownBlocks,
  parseTableAlignments,
  splitTableRow,
} from '../../../../packages/yino-ui-core/src/components/conversation/markdownBlocks.ts';
import { MarkdownTable } from '../../../../packages/yino-ui-core/src/components/conversation/MarkdownTable.tsx';

test('splitTableRow handles escaped pipes, single and double backtick pipes', () => {
  assert.deepEqual(splitTableRow('| a \\| b | `x | y` | z |'), ['a | b', '`x | y`', 'z']);
  assert.deepEqual(splitTableRow('| ``a | b`` | ok |'), ['``a | b``', 'ok']);
});

test('setext divider without pipe is not misparsed as table and header-only table avoids compact jump', () => {
  const nonTable = parseMarkdownBlocks('选型 A | 选型 B\n---');
  assert.equal(nonTable[0].kind, 'paragraph');
  assert.equal(nonTable[1].kind, 'divider');
  assert.deepEqual(classifyTableColumns([['参数', '说明']]), ['label', 'label']);
});

test('parseTableAlignments extracts left, center, and right alignment', () => {
  assert.deepEqual(parseTableAlignments('| :--- | :---: | ---: |'), ['left', 'center', 'right']);
});

test('classifyTableColumns protects compact status and label columns from crushing', () => {
  const rows = [
    ['参数', '原配置', '推荐配置', '变更', '依据'],
    ['堆下限', '`-XX:InitialRAMPercentage=40.0`', '`-Xms3686m`', '替换', '实测 InitialRAMPercentage 只设初始堆、不设 MinHeapSize，Full GC 后缩到 8M'],
    ['Dump 路径', '`-XX:HeapDumpPath=/tmp/oss/dump.hprof`', '`-XX:HeapDumpPath=/tmp/oss`', '改目录', '固定文件名第二次 OOM 报 File exists 无 dump'],
  ];
  assert.deepEqual(classifyTableColumns(rows), ['compact', 'prose', 'prose', 'compact', 'prose']);
});

test('computeTableLayout bounds long columns and prevents runaway horizontal scroll', () => {
  const jvmRows = [
    ['参数', '原配置', '推荐配置', '变更', '依据'],
    ['堆下限', '`-XX:InitialRAMPercentage=40.0`', '`-Xms3686m`', '替换', '实测 InitialRAMPercentage 只设初始堆、不设 MinHeapSize，Full GC 后缩到 8M'],
    ['Dump 路径', '`-XX:HeapDumpPath=/tmp/oss/dump.hprof`', '`-XX:HeapDumpPath=/tmp/oss`', '改目录', '固定文件名第二次 OOM 报 File exists 无 dump'],
  ];
  const jvmLayout = computeTableLayout(jvmRows);
  assert.ok(jvmLayout.minWidthPx <= 760, `expected <=760, got ${jvmLayout.minWidthPx}`);
  const jvmSum = jvmLayout.widthPercents.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(jvmSum - 100) < 0.05, `expected ~100%, got ${jvmSum}`);
  assert.ok(jvmLayout.widthPercents[4] > jvmLayout.widthPercents[3]);

  const longUrlRows = [
    ['字段', '说明', '示例'],
    ['endpoint', '服务地址说明', 'https://example.com/' + 'a'.repeat(480)],
  ];
  const longUrlLayout = computeTableLayout(longUrlRows);
  assert.ok(longUrlLayout.minWidthPx <= 370, `expected <=370, got ${longUrlLayout.minWidthPx}`);

  const wideRows = [
    Array.from({ length: 9 }, (_, i) => `列${i + 1}`),
    Array.from({ length: 9 }, (_, i) => (i === 4 ? 'x'.repeat(1000) : `值${i + 1}`)),
  ];
  const wideLayout = computeTableLayout(wideRows);
  assert.ok(wideLayout.minWidthPx <= 1400, `expected <=1400, got ${wideLayout.minWidthPx}`);

  const html = renderToStaticMarkup(
    React.createElement(MarkdownTable, {
      blockKey: 't0',
      rows: longUrlRows,
      alignments: ['left', 'left', 'left'],
      columnKinds: longUrlLayout.kinds,
      tableLayout: longUrlLayout,
      art: { workspaceRoot: null, inTable: true },
    }),
  );
  assert.match(html, /table-fixed/);
  assert.match(html, /<colgroup>/);
  assert.match(html, /overflow-wrap:anywhere/);
  assert.match(html, /touch-action:pan-x_pan-y/);
  assert.match(html, /overscroll-x-contain/);
  assert.match(html, /px-2\.5/);
  assert.doesNotMatch(html, /min-w-\[200px\]/);
});

test('parseMarkdownBlocks supports H1-H6, unchecked task lists, callouts, and raw memo stability', () => {
  const base = [
    '##### 五级标题',
    '',
    '- [ ] 未完成 A',
    '- [ ] 未完成 B',
    '',
    '> [!WARNING] 注意事项',
    '>',
    '> 第二段说明',
    '',
    '第一段。',
  ].join('\n');
  const blocks = parseMarkdownBlocks(base);
  assert.equal(blocks[0].kind, 'heading');
  assert.equal(blocks[0].level, 5);
  assert.equal(blocks[1].kind, 'list');
  assert.deepEqual(blocks[1].taskChecks, [false, false]);
  assert.equal(blocks[2].kind, 'quote');
  assert.equal(blocks[2].callout, 'warning');
  assert.deepEqual(blocks[2].paragraphs, ['注意事项', '第二段说明']);

  const extended = parseMarkdownBlocks(`${base}继续流式输出`);
  assert.equal(extended[0].raw, blocks[0].raw);
  assert.equal(extended[1].raw, blocks[1].raw);
  assert.equal(extended[2].raw, blocks[2].raw);
  assert.notEqual(extended[3].raw, blocks[3].raw);
});

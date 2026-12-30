import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REORDER_DRAG_THRESHOLD_PX,
  computeDropHalf,
  computeReorderedSessionIds,
  shouldActivatePointerDrag,
} from '../src/components/sessionReorder.ts';

test('位移不足阈值不触发拖拽重排', () => {
  assert.equal(shouldActivatePointerDrag(10, 10, 13, 12), false);
  assert.equal(shouldActivatePointerDrag(10, 10, 10 + REORDER_DRAG_THRESHOLD_PX, 10), true);
  assert.equal(shouldActivatePointerDrag(10, 10, 10, 10 + REORDER_DRAG_THRESHOLD_PX), true);
});

test('落点判定区分上半区与下半区', () => {
  assert.equal(computeDropHalf(109, 100, 36), 'before');
  assert.equal(computeDropHalf(118, 100, 36), 'after');
  assert.equal(computeDropHalf(130, 100, 36), 'after');
});

test('会话重排支持前移与后移', () => {
  assert.deepEqual(
    computeReorderedSessionIds(['a', 'b', 'c', 'd'], 'd', 'b', 'before'),
    ['a', 'd', 'b', 'c'],
  );
  assert.deepEqual(
    computeReorderedSessionIds(['a', 'b', 'c', 'd'], 'a', 'c', 'after'),
    ['b', 'c', 'a', 'd'],
  );
});

test('拖到自身、未知节点或顺序未变化时返回 null', () => {
  assert.equal(computeReorderedSessionIds(['a', 'b', 'c'], 'b', 'b', 'before'), null);
  assert.equal(computeReorderedSessionIds(['a', 'b', 'c'], 'x', 'b', 'before'), null);
  assert.equal(computeReorderedSessionIds(['a', 'b', 'c'], 'a', 'x', 'before'), null);
  assert.equal(computeReorderedSessionIds(['a', 'b', 'c'], 'a', 'b', 'before'), null);
  assert.equal(computeReorderedSessionIds(['a', 'b', 'c'], 'b', 'a', 'after'), null);
});

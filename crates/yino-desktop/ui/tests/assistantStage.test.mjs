import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  STAGE_ORB_EXTENT,
  STAGE_FAN_SIDE_EXTENT,
  STAGE_FAN_LABEL_EXTENT,
  STAGE_FAN_VERTICAL_EXTENT,
  computeAssistantStage,
} from '../src/island/assistantStageModel.ts';

const here = dirname(fileURLToPath(import.meta.url));
const rustSource = readFileSync(
  join(here, '..', '..', 'src', 'companion_floating_platform.rs'),
  'utf8',
);

function extentsOf(stage) {
  const leftExt = stage.orbLeft + 24;
  const topExt = stage.orbTop + 24;
  return {
    left: leftExt,
    right: stage.contentWidth - leftExt,
    top: topExt,
    bottom: stage.contentHeight - topExt,
  };
}

function contains(outerStage, innerStage) {
  const o = extentsOf(outerStage);
  const i = extentsOf(innerStage);
  return o.left >= i.left && o.right >= i.right && o.top >= i.top && o.bottom >= i.bottom;
}

test('TS 舞台外扩常量与 Rust 几何 SSOT 完全一致', () => {
  const pairs = [
    ['COLLAPSED_ORB_EXTENT', STAGE_ORB_EXTENT],
    ['COLLAPSED_FAN_SIDE_EXTENT', STAGE_FAN_SIDE_EXTENT],
    ['COLLAPSED_FAN_LABEL_EXTENT', STAGE_FAN_LABEL_EXTENT],
    ['COLLAPSED_FAN_VERTICAL_EXTENT', STAGE_FAN_VERTICAL_EXTENT],
  ];
  for (const [name, value] of pairs) {
    const match = rustSource.match(new RegExp(`pub const ${name}: f64 = ([0-9.]+);`));
    assert.ok(match, `Rust 缺少常量 ${name}`);
    assert.equal(Number(match[1]), value, `${name} 两侧必须相等`);
  }
});

test('静息无气泡舞台收为 56 内容宽（外框 92x92）且球居中', () => {
  const stage = computeAssistantStage({ fanOpen: false, fanSide: 'left' });
  assert.deepEqual(stage, { contentWidth: 56, contentHeight: 56, orbLeft: 4, orbTop: 4 });
});

test('扇形展开紧贴三键，标签仅在可见时扩展扇形侧且左右镜像对称', () => {
  const leftFan = computeAssistantStage({ fanOpen: true, fanSide: 'left' });
  assert.equal(leftFan.contentWidth, 86 + 28);
  assert.equal(leftFan.contentHeight, 78 + 78);
  assert.equal(leftFan.orbLeft, 86 - 24);

  const rightFan = computeAssistantStage({ fanOpen: true, fanSide: 'right' });
  assert.equal(rightFan.orbLeft, 28 - 24);
  assert.equal(leftFan.contentWidth, rightFan.contentWidth);
  assert.equal(
    leftFan.contentWidth - leftFan.orbLeft - 48,
    rightFan.orbLeft,
    '两侧扇形展开时左右留白必须镜像相等',
  );

  const hiddenLabel = computeAssistantStage({ fanOpen: false, fanLabel: true, fanSide: 'left' });
  assert.equal(hiddenLabel.contentWidth, 56, '非扇形展开时标签标记不得撑大窗口');

  const shownLabel = computeAssistantStage({ fanOpen: true, fanLabel: true, fanSide: 'left' });
  assert.equal(shownLabel.contentWidth, 124 + 28);
  assert.ok(contains(shownLabel, leftFan));
});

test('扇形展开忽略隐藏气泡尺寸且标签严格包含扇形，无气泡时逐边单调', () => {
  for (const fanSide of ['left', 'right']) {
    for (const [bw, bh] of [
      [null, null],
      [60, 28],
      [150, 36],
      [192, 50],
    ]) {
      const idle = computeAssistantStage({
        fanOpen: false,
        bubbleWidth: bw,
        bubbleHeight: bh,
        fanSide,
      });
      const fan = computeAssistantStage({
        fanOpen: true,
        bubbleWidth: bw,
        bubbleHeight: bh,
        fanSide,
      });
      const fanBare = computeAssistantStage({ fanOpen: true, fanSide });
      const label = computeAssistantStage({
        fanOpen: true,
        fanLabel: true,
        bubbleWidth: bw,
        bubbleHeight: bh,
        fanSide,
      });
      assert.deepEqual(fan, fanBare, `fan 展开时气泡隐藏，不得撑大窗口 (${fanSide}, ${bw}, ${bh})`);
      if (bw === null) {
        assert.ok(contains(fan, idle), `无气泡时 fan 必须包含 idle (${fanSide})`);
      }
      assert.ok(contains(label, fan), `label 必须包含 fan (${fanSide}, ${bw}, ${bh})`);
    }
  }

  const invalid = computeAssistantStage({
    fanOpen: false,
    bubbleWidth: Number.NaN,
    bubbleHeight: -5,
    fanSide: 'left',
  });
  assert.equal(invalid.contentWidth, 56);
  assert.equal(invalid.contentHeight, 56);
});

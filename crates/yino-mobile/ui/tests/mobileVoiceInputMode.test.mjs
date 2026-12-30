import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCancelProgress } from '../../../../packages/yino-ui-core/src/components/conversation/useHoldToTalk.ts';
import { shouldReturnToTextAfterDictation } from '../../../../packages/yino-ui-core/src/components/conversation/useMobileVoiceInputMode.ts';

test('computeCancelProgress: clamps between 0 and 1 and rounds to 2 decimals', () => {
  assert.equal(computeCancelProgress(500, 520, 68), 0);
  assert.equal(computeCancelProgress(500, 500, 68), 0);
  assert.equal(computeCancelProgress(500, 466, 68), 0.5);
  assert.equal(computeCancelProgress(500, 432, 68), 1);
  assert.equal(computeCancelProgress(500, 300, 68), 1);
  assert.equal(computeCancelProgress(500, 480, 0), 0);
});

test('shouldReturnToTextAfterDictation: returns to text only when dictation commits new text', () => {
  assert.equal(shouldReturnToTextAfterDictation('voice', '', '你好', true), true);
  assert.equal(shouldReturnToTextAfterDictation('voice', '原有', '原有 你好', true), true);
  assert.equal(shouldReturnToTextAfterDictation('voice', '', '', true), false);
  assert.equal(shouldReturnToTextAfterDictation('voice', '原有', '原有', true), false);
  assert.equal(shouldReturnToTextAfterDictation('voice', '', '你好', false), false);
  assert.equal(shouldReturnToTextAfterDictation('text', '', '你好', true), false);
});

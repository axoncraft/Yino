import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyFileIntents,
  classifyTextIntents,
  summarizeClipboardPreview,
} from '../../../../packages/yino-ui-core/src/companionIntents.ts';

test('classifies error text into debugging intents', () => {
  const intents = classifyTextIntents('Error: Cannot find module ./foo at line 12');
  assert.equal(intents.length, 3);
  assert.equal(intents[0].label, '解释报错');
  assert.equal(intents[1].label, '排查根因');
});

test('classifies url text into link intents', () => {
  const intents = classifyTextIntents('https://example.com/article');
  assert.equal(intents[0].label, '总结链接');
});

test('classifies local paths without treating them as foreign text', () => {
  const winIntents = classifyTextIntents('C:\\Users\\demo\\projects\\image-generation');
  assert.equal(winIntents[0].label, '查看路径');
  assert.ok(!winIntents.some((item) => item.label === '翻译成中文'));

  const unixIntents = classifyTextIntents('/Users/demo/workspace/yino-mobile-app');
  assert.equal(unixIntents[0].label, '查看路径');
});

test('classifies file extensions into tailored intents', () => {
  assert.equal(classifyFileIntents(['shot.png'])[0].label, '识图解读');
  assert.equal(classifyFileIntents(['report.pdf'])[0].label, '总结要点');
  assert.equal(classifyFileIntents(['main.rs'])[0].label, '排查问题');
});

test('summarizes clipboard preview cleanly', () => {
  const res = summarizeClipboardPreview('line1\nline2\n  line3  ');
  assert.equal(res.lineCount, 3);
  assert.equal(res.preview, 'line1 line2 line3');
});

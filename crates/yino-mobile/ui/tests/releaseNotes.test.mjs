import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractReleaseSummary,
  formatInlineCodeParts,
  normalizeVersionTag,
  parseReleaseNotes,
} from '@yino/ui-core/releaseNotes';

test('normalizeVersionTag 剥离空白与多个前导 v', () => {
  assert.equal(normalizeVersionTag('v0.3.1'), '0.3.1');
  assert.equal(normalizeVersionTag('  VV0.3.2 '), '0.3.2');
  assert.equal(normalizeVersionTag('0.3.1'), '0.3.1');
  assert.equal(normalizeVersionTag(''), '');
  assert.equal(normalizeVersionTag(null), '');
});

test('extractReleaseSummary 仅保留更新说明并剔除折叠安装与产物表', () => {
  const raw = [
    '## 更新说明',
    '',
    '### Added',
    '- **桌面端 · 启动体验**：减少闪屏',
    '',
    '### Fixed',
    '- **移动端 · 键盘交互**：修复空白上移',
    '',
    '---',
    '',
    '<details>',
    '<summary>安装方式、文件校验与平台产物（v0.3.1）</summary>',
    '### 安装方式',
    'curl -fsSL https://example.invalid | sh',
    '</details>',
  ].join('\n');

  const summary = extractReleaseSummary(raw);
  assert.match(summary, /### Added/);
  assert.match(summary, /减少闪屏/);
  assert.match(summary, /修复空白上移/);
  assert.doesNotMatch(summary, /## 更新说明/);
  assert.doesNotMatch(summary, /安装方式/);
  assert.doesNotMatch(summary, /<details>/);
});

test('extractReleaseSummary 剔除旧版纯安装模板并保留普通说明', () => {
  const legacy = [
    '## Yino v0.3.1',
    '',
    '### 安装方式',
    'curl -fsSL https://example.invalid | sh',
  ].join('\n');
  assert.equal(extractReleaseSummary(legacy), '');
  assert.equal(extractReleaseSummary('修复多项稳定性问题'), '修复多项稳定性问题');
});

test('parseReleaseNotes 解析为结构化分组并拆分行内代码', () => {
  const parsed = parseReleaseNotes(
    [
      '## [0.3.1] - 2026-12-31',
      '### Added',
      '- **通用 · 办公模式**：支持 `Apache-2.0` 许可证说明',
      '### Fixed',
      '- 修复导出异常',
    ].join('\n'),
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, '新增');
  assert.equal(parsed[0].tone, 'added');
  assert.deepEqual(parsed[0].items[0], {
    lead: '通用 · 办公模式',
    text: '支持 `Apache-2.0` 许可证说明',
  });
  assert.equal(parsed[1].title, '修复');
  assert.equal(parsed[1].tone, 'fixed');
  assert.deepEqual(parsed[1].items[0], { text: '修复导出异常' });

  assert.deepEqual(formatInlineCodeParts('支持 `Apache-2.0` 许可'), [
    { code: false, text: '支持 ' },
    { code: true, text: 'Apache-2.0' },
    { code: false, text: ' 许可' },
  ]);
});

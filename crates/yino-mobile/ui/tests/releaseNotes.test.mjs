import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractReleaseSummary,
  normalizeVersionTag,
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

test('extractReleaseSummary 对摘要幂等，可直接交给 Markdown 预览渲染', () => {
  const summary = [
    '### Added',
    '- **通用 · 办公模式**：支持 `Apache-2.0` 许可证说明',
    '',
    '### Fixed',
    '- 修复导出异常',
  ].join('\n');
  assert.equal(extractReleaseSummary(summary), summary);

  const wrapped = [
    '## 更新说明',
    '',
    summary,
    '',
    '---',
    '',
    '<details>',
    '<summary>安装方式、文件校验与平台产物</summary>',
    '</details>',
  ].join('\n');
  assert.equal(extractReleaseSummary(wrapped), summary);
  assert.equal(extractReleaseSummary(extractReleaseSummary(wrapped)), summary);
});

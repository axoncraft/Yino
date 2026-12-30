import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { idleTrailingClass } from '../src/components/sidebarRowTrailing.ts';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'src', 'components', 'SidebarRows.tsx'), 'utf8');

test('菜单打开时静止态只有 hidden，绝不携带 inline-flex', () => {
  for (const layout of ['', 'gap-1.5', 'group-hover:hidden group-focus-within:hidden']) {
    const cls = idleTrailingClass(true, layout);
    assert.equal(cls, 'hidden');
    assert.ok(!cls.split(/\s+/).includes('inline-flex'));
  }
});

test('菜单关闭时静止态为 inline-flex 且保留悬浮与聚焦让位', () => {
  const cls = idleTrailingClass(false, 'gap-1.5 group-hover:hidden group-focus-within:hidden');
  const tokens = cls.split(/\s+/);
  assert.ok(tokens.includes('inline-flex'));
  assert.ok(!tokens.includes('hidden'), '独立 hidden 不能与 inline-flex 同时出现');
  assert.ok(tokens.includes('group-hover:hidden'));
  assert.ok(tokens.includes('group-focus-within:hidden'));
});

test('会话行与工作区行统一走互斥 helper，源码无叠加写法回潮', () => {
  const calls = source.match(/idleTrailingClass\(\s*menuOpen,/g) ?? [];
  assert.equal(calls.length, 2, '会话行与工作区行都必须调用 idleTrailingClass');
  assert.doesNotMatch(source, /inline-flex[^`]*\$\{\s*menuOpen\s*\?\s*'hidden'/);
});

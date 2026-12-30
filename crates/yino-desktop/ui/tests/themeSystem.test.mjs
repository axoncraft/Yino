import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  THEME_CHOICES,
  applyTheme,
  normalizeThemeId,
  onThemeChange,
  resolveTheme,
} from '../../../../packages/yino-ui-core/src/theme.ts';

test('THEME_CHOICES 包含 paper、obsidian 与 system 三档', () => {
  const ids = THEME_CHOICES.map((item) => item.id);
  const labels = THEME_CHOICES.map((item) => item.label);
  assert.deepEqual(ids, ['paper', 'obsidian', 'system']);
  assert.deepEqual(labels, ['素宣', '曜石', '跟随系统']);
});

test('normalizeThemeId 正确归一化 system 并对未知值回落 paper', () => {
  assert.equal(normalizeThemeId('paper'), 'paper');
  assert.equal(normalizeThemeId('obsidian'), 'obsidian');
  assert.equal(normalizeThemeId('system'), 'system');
  assert.equal(normalizeThemeId('unknown'), 'paper');
  assert.equal(normalizeThemeId(null), 'paper');
});

test('resolveTheme 在无 matchMedia 时安全解析 system 为 paper', () => {
  assert.equal(resolveTheme('paper'), 'paper');
  assert.equal(resolveTheme('obsidian'), 'obsidian');
  assert.equal(resolveTheme('system'), 'paper');
});

test('tokens.css 的 .disable-transitions 仅关闭 transition，禁止关闭 animation 以免闪烁', () => {
  const css = fs.readFileSync(
    new URL('../../../../packages/yino-ui-core/src/tokens.css', import.meta.url),
    'utf8',
  );
  const match = css.match(/\.disable-transitions[^{]*\{([^}]*)\}/);
  assert.ok(match, '应存在 .disable-transitions 规则');
  assert.match(match[1], /transition\s*:\s*none\s*!important/);
  assert.doesNotMatch(match[1], /animation\s*:\s*none/);
});

test('applyTheme 对未变化的实际调色板保持幂等，不触发瞬切锁与回调', () => {
  const classes = new Set();
  const store = new Map();
  const root = {
    dataset: {},
    style: { colorScheme: 'light' },
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
    },
  };
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = { documentElement: root };
  globalThis.window = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    },
    requestAnimationFrame: (cb) => {
      cb(0);
      return 1;
    },
    getComputedStyle: () => ({ color: '' }),
  };

  let calls = 0;
  const unsubscribe = onThemeChange(() => {
    calls += 1;
  });
  try {
    applyTheme('paper');
    applyTheme('system');
    assert.equal(calls, 0);
    assert.equal(classes.size, 0);

    applyTheme('obsidian');
    assert.equal(calls, 1);
    assert.equal(root.dataset.theme, 'obsidian');

    applyTheme('obsidian');
    assert.equal(calls, 1);
  } finally {
    unsubscribe();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

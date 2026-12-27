import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseLinkToken,
  parseStandaloneLink,
  scanInline,
} from '../src/components/conversation/markdownInlineScan.ts';

test('scanInline handles balanced parentheses in link destinations without trailing paren', () => {
  const tokens = scanInline('点击 [异常链接](javascript:alert(1)) 结束');
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].kind, 'link');
  assert.equal(tokens[0].text, '[异常链接](javascript:alert(1))');
  assert.deepEqual(parseLinkToken(tokens[0].text), {
    label: '异常链接',
    url: 'javascript:alert(1)',
  });
});

test('parseStandaloneLink preserves balanced parens and ignores surrounding prose', () => {
  assert.deepEqual(
    parseStandaloneLink('[词条](https://en.wikipedia.org/wiki/Foo_(bar))'),
    { label: '词条', url: 'https://en.wikipedia.org/wiki/Foo_(bar)' },
  );
  assert.equal(parseStandaloneLink('前文 [链接](https://example.com)'), null);
});

test('scanInline distinguishes images from links and keeps emphasis scanning monotonic', () => {
  const tokens = scanInline('![说明](C:/a (1)/b.png) 与 **加粗** 和 `代码`');
  assert.deepEqual(
    tokens.map((t) => [t.kind, t.text]),
    [
      ['image', '![说明](C:/a (1)/b.png)'],
      ['strong', '**加粗**'],
      ['code', '`代码`'],
    ],
  );
});

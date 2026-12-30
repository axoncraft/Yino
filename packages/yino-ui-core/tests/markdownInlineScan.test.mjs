import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseLinkToken,
  parseStandaloneLink,
  parseStandaloneMediaBlock,
  parseStandaloneMediaLine,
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

test('parseStandaloneMediaLine parses multiple media items and angle-bracket paths', () => {
  assert.deepEqual(
    parseStandaloneMediaLine('![封面](<E:/My Docs/a (1).png>)  ![配音](C:/out/voice.mp3)'),
    [
      { alt: '封面', destination: 'E:/My Docs/a (1).png' },
      { alt: '配音', destination: 'C:/out/voice.mp3' },
    ],
  );
  assert.deepEqual(
    parseStandaloneMediaLine('![封面](C:/out/a.png "主视觉")'),
    [{ alt: '封面', destination: 'C:/out/a.png' }],
  );
});

test('parseStandaloneMediaLine rejects prose or plain links mixed with media', () => {
  assert.equal(parseStandaloneMediaLine('看这里：![封面](a.png)'), null);
  assert.equal(parseStandaloneMediaLine('![封面](a.png) 以上是预览'), null);
  assert.equal(parseStandaloneMediaLine('[文件](a.apk)'), null);
  assert.equal(parseStandaloneMediaLine('![](  )'), null);
});

test('parseStandaloneMediaBlock flattens non-empty media lines across blank lines in order', () => {
  assert.deepEqual(
    parseStandaloneMediaBlock('![图1](a.png)\n\n![片1](b.mp4) ![包1](c.apk)\n'),
    [
      { alt: '图1', destination: 'a.png' },
      { alt: '片1', destination: 'b.mp4' },
      { alt: '包1', destination: 'c.apk' },
    ],
  );
  assert.equal(parseStandaloneMediaBlock('![图1](a.png)\n\n中间一段说明'), null);
});

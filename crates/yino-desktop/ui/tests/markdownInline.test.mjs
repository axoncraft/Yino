import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fallbackPreviewRoot, parseLocalFileLink } from '../src/components/conversation/filePaths.ts';
import { renderInline } from '../src/components/conversation/MarkdownInline.tsx';
import {
  parseStandaloneLink,
  parseStandaloneLinkBlock,
  scanInline,
} from '../src/components/conversation/markdownInlineScan.ts';

/*
 * 行内标记扫描的回归测试。
 *
 * 这条测试守的是一个真实事故：行内扫描曾共用一个带 `g` 标志的正则，而 `lastIndex`
 * 记在正则对象自身；强调类记号要递归扫描它的内部文本，递归会把 `lastIndex` 改到内层
 * 字符串的位置，外层回来继续扫描就从一个更早的位置重新命中同一个记号，光标不前进、
 * 记号无限增长，最终把渲染进程撑到内存不足（真机表现为整个界面卡死、只能落到引导页）。
 *
 * 因此这里断言的核心不是样式，而是「一定会终止，且记号数有界」。
 */

test('嵌套强调必须终止且记号有界（曾因共享 lastIndex 无限循环）', () => {
    const cases = [
        '**粗体**',
        '**外层 *内层* 收尾**',
        '~~删除 **加粗** 收尾~~',
        '*斜体* 与 `代码` 与 **粗体**',
        '**a *b* c** 尾随 *d*',
        '**a** **b** **c** **d**',
        '*[链接](https://example.com) 里的斜体*',
    ];
    for (const source of cases) {
        const tokens = scanInline(source);
        assert.ok(tokens.length > 0, `应扫出记号：${source}`);
        assert.ok(
            tokens.length <= source.length,
            `记号数必须有界（源 ${source.length} 字符，实得 ${tokens.length} 个）`,
        );
        // 记号必须落在源文本内，且不越过它的长度。
        for (const token of tokens) {
            assert.ok(token.index >= 0 && token.index + token.text.length <= source.length, `记号越界：${source}`);
        }
    }
});

test('记号按出现顺序返回，起点单调不减', () => {
    const tokens = scanInline('**一** 与 *二* 与 `三`');
    assert.deepEqual(
        tokens.map((token) => token.kind),
        ['strong', 'em', 'code'],
    );
    for (let index = 1; index < tokens.length; index += 1) {
        assert.ok(tokens[index].index > tokens[index - 1].index, '起点必须递增');
    }
});

test('强调类记号带出内部文本，代码里的标记不被当作标记', () => {
    const [strong] = scanInline('**粗**');
    assert.equal(strong.kind, 'strong');
    assert.equal(strong.inner, '粗');

    const code = scanInline('`**不是粗体**`');
    assert.equal(code.length, 1, '整段应只扫出一个记号');
    assert.equal(code[0].kind, 'code');
    assert.equal(code[0].inner, '**不是粗体**');
});

test('独占行与连续独占行链接可识别为原生链接卡片，混合文本与图片排除', () => {
    const jdUrl =
        'openapp.jdmobile://virtual?params=%7B%22category%22%3A%22jump%22%2C%22skuId%22%3A%2210086481777078%22%7D';
    assert.deepEqual(parseStandaloneLink(`[京东洁丽雅棉拖](${jdUrl})`), {
        label: '京东洁丽雅棉拖',
        url: jdUrl,
    });
    assert.deepEqual(
        parseStandaloneLinkBlock(
            `[京东洁丽雅棉拖](${jdUrl})\n  [淘宝商品](taobao://item.taobao.com/item.htm?id=123)  `,
        ),
        [
            { label: '京东洁丽雅棉拖', url: jdUrl },
            { label: '淘宝商品', url: 'taobao://item.taobao.com/item.htm?id=123' },
        ],
    );
    assert.equal(parseStandaloneLink('![截图](a.png)'), null);
    assert.equal(parseStandaloneLink(`推荐 [京东洁丽雅棉拖](${jdUrl})`), null);
    assert.equal(parseStandaloneLink(`[京东洁丽雅棉拖](${jdUrl}) 很好穿`), null);
    assert.equal(parseStandaloneLink(`[a](https://1.com) [b](https://2.com)`), null);
    assert.equal(parseStandaloneLink(`\`[京东](${jdUrl})\``), null);
    assert.equal(parseStandaloneLink('[京东](openapp.jdmobile://virtual?params=%7B'), null);
    assert.equal(
        parseStandaloneLinkBlock(`请看：\n[京东洁丽雅棉拖](${jdUrl})`),
        null,
    );
});

test('parseLocalFileLink 识别本地文件与 file:/// 路径及行号，拒绝外链与危险协议', () => {
    assert.deepEqual(
        parseLocalFileLink('C:/Users/example/.yino/data/tmp/12月线上异常工单分析.md'),
        { path: 'C:/Users/example/.yino/data/tmp/12月线上异常工单分析.md' },
    );
    assert.deepEqual(
        parseLocalFileLink('file:///C:/Users/example/.yino/data/tmp/%E5%88%86%E6%9E%90.md#L10-L20'),
        { path: 'C:/Users/example/.yino/data/tmp/分析.md', line: 10 },
    );
    assert.deepEqual(
        parseLocalFileLink('file:///tmp/report.md#L42'),
        { path: '/tmp/report.md', line: 42 },
    );
    assert.deepEqual(
        parseLocalFileLink('~/.yino/data/tmp/notes.md'),
        { path: '~/.yino/data/tmp/notes.md' },
    );
    assert.deepEqual(
        parseLocalFileLink('docs/report.md:18'),
        { path: 'docs/report.md', line: 18 },
    );
    assert.deepEqual(
        parseLocalFileLink('./summary.docx'),
        { path: './summary.docx' },
    );
    for (const rejected of [
        'https://example.com/a.md',
        'http://example.com/a.md',
        'mailto:user@example.com',
        'taobao://item.taobao.com/item.htm?id=1',
        'javascript:alert(1)',
        'data:text/html,hi',
        '//example.com/a.md',
        'www.example.com',
        '#section',
    ]) {
        assert.equal(parseLocalFileLink(rejected), null, `应拒绝非本地文件链接：${rejected}`);
    }
});

test('renderInline 将本地文件 Markdown 链接渲染为预览按钮而非外链', () => {
    const html = renderToStaticMarkup(
        React.createElement(
            React.Fragment,
            null,
            ...renderInline(
                '详见 [异常工单分析](C:/Users/example/.yino/data/tmp/分析.md) 与 [官网](https://example.com)。',
                'k',
                {
                    workspaceRoot: null,
                    openFile: () => undefined,
                    openLink: () => undefined,
                },
            ),
        ),
    );
    assert.match(html, /打开预览 C:\/Users\/example\/\.yino\/data\/tmp\/分析\.md/);
    assert.match(html, /异常工单分析/);
    assert.match(html, /title="https:\/\/example\.com"/);
});

test('fallbackPreviewRoot 在无工作区时为绝对路径推导父目录作为网关 root', () => {
    assert.equal(fallbackPreviewRoot('C:/repo', 'docs/a.md'), 'C:/repo');
    assert.equal(
        fallbackPreviewRoot(null, 'C:/Users/example/.yino/data/tmp/分析.md'),
        'C:/Users/example/.yino/data/tmp',
    );
    assert.equal(fallbackPreviewRoot(null, 'C:/a.md'), 'C:/');
    assert.equal(fallbackPreviewRoot(null, '/tmp/example/a.md'), '/tmp/example');
    assert.equal(fallbackPreviewRoot(null, '/a.md'), '/');
    assert.equal(fallbackPreviewRoot(null, 'docs/a.md'), '');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTERNAL_APP_SCHEMES,
  externalLinkScheme,
  needsExternalAppConfirm,
  openWebLink,
  setExternalLinkConfirm,
} from '@axon/ui-core/conversation/openWebLink';
import { QR_ALBUM_MAX_SIDE } from '../src/components/qrDecode.ts';
import { decodeQrFromImage } from '../src/layout/nativeBridge.ts';

test('网页与已登记的应用协议可分发，危险协议一律不识别', () => {
  assert.equal(externalLinkScheme('https://item.jd.com/10086481777078.html'), 'https');
  assert.equal(externalLinkScheme('  http://192.168.10.99:3143  '), 'http');
  assert.equal(externalLinkScheme('taobao://item.taobao.com/item.htm?id=969339199043'), 'taobao');
  assert.equal(externalLinkScheme('openapp.jdmobile://virtual?params=%7B%7D'), 'openapp.jdmobile');
  assert.equal(externalLinkScheme('mailto:someone@example.com'), 'mailto');
  assert.equal(externalLinkScheme('tel:13800138000'), 'tel');

  for (const bad of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'content://com.android.settings',
    'axon://pair/abc',
    '不是链接',
  ]) {
    assert.equal(externalLinkScheme(bad), null, bad);
  }
});

test('只有已登记的非网页协议需要用户确认，白名单与 Rust 侧逐项一致', () => {
  assert.equal(needsExternalAppConfirm('https://example.com'), false);
  assert.equal(needsExternalAppConfirm('taobao://item.taobao.com/item.htm?id=1'), true);
  assert.equal(needsExternalAppConfirm('openapp.jdmobile://virtual?params=%7B%7D'), true);
  assert.equal(needsExternalAppConfirm('file:///etc/passwd'), false);
  assert.deepEqual([...EXTERNAL_APP_SCHEMES].sort(), [
    'alipays',
    'dingtalk',
    'mailto',
    'openapp.jdmobile',
    'pinduoduo',
    'qq',
    'tbopen',
    'tel',
    'taobao',
    'tmall',
    'weixin',
  ].sort());
});

test('确认器拒绝时不发起 IPC，取消原因可读', async () => {
  const seen = [];
  setExternalLinkConfirm(async (url) => {
    seen.push(url);
    return false;
  });
  try {
    assert.equal(
      await openWebLink('  openapp.jdmobile://virtual?params=%7B%7D  '),
      '已取消打开外部应用',
    );
    assert.deepEqual(seen, ['openapp.jdmobile://virtual?params=%7B%7D']);
  } finally {
    setExternalLinkConfirm(null);
  }
});

test('长按图片解码沿用相册上限与同一套 jsQR 解码器', async () => {
  assert.equal(QR_ALBUM_MAX_SIDE, 2048);
  const originalFetch = globalThis.fetch;
  const originalCreate = globalThis.URL.createObjectURL;
  const originalRevoke = globalThis.URL.revokeObjectURL;
  const originalImage = globalThis.Image;
  const originalDocument = globalThis.document;
  let canvasWidth = 0;
  let canvasHeight = 0;
  globalThis.fetch = async () => ({
    ok: true,
    headers: new Map([['content-type', 'image/png']]),
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  globalThis.URL.createObjectURL = () => 'blob:test-qr';
  globalThis.URL.revokeObjectURL = () => undefined;
  globalThis.Image = class {
    naturalWidth = 4000;
    naturalHeight = 2000;
    set src(_value) {
      setTimeout(() => this.onload?.(), 0);
    }
  };
  globalThis.document = {
    createElement: () => ({
      set width(value) { canvasWidth = value; },
      get width() { return canvasWidth; },
      set height(value) { canvasHeight = value; },
      get height() { return canvasHeight; },
      getContext: () => ({
        drawImage: () => undefined,
        getImageData: () => ({
          data: new Uint8ClampedArray(canvasWidth * canvasHeight * 4),
          width: canvasWidth,
          height: canvasHeight,
        }),
      }),
    }),
  };
  try {
    assert.equal(await decodeQrFromImage('blob:test-qr'), null);
    assert.equal(canvasWidth, 2048);
    assert.equal(canvasHeight, 1024);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.URL.createObjectURL = originalCreate;
    globalThis.URL.revokeObjectURL = originalRevoke;
    globalThis.Image = originalImage;
    globalThis.document = originalDocument;
  }
});

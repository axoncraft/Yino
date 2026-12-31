import test from 'node:test';
import assert from 'node:assert/strict';
import { createTauriHostBridge, getHostBridge, registerHostBridge } from '@yino/ui-core/hostBridge';
import {
  clipboardInspectSummary,
  clipboardReadText,
  clipboardStageImage,
  clipboardWriteText,
} from '@yino/ui-core/ipc';

const HAD_WINDOW = 'window' in globalThis;
const REAL_WINDOW = globalThis.window;
const NAVIGATOR_DESC = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function restoreGlobals(previousBridge) {
  registerHostBridge(previousBridge);
  if (HAD_WINDOW) globalThis.window = REAL_WINDOW;
  else delete globalThis.window;
  if (NAVIGATOR_DESC !== undefined) {
    Object.defineProperty(globalThis, 'navigator', NAVIGATOR_DESC);
  } else {
    delete globalThis.navigator;
  }
}

function installHostWindow(invokeImpl) {
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: invokeImpl,
    },
  };
}

function installNavigatorClipboard(clipboardImpl) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { clipboard: clipboardImpl },
  });
}

test('移动宿主原生 clipboard_write_text 成功时直接完成且不触发网页兜底', async () => {
  const previousBridge = getHostBridge();
  const calls = [];
  let webCalled = false;

  installHostWindow(async (cmd, args) => {
    calls.push({ cmd, args });
    return null;
  });
  installNavigatorClipboard({
    writeText: async () => {
      webCalled = true;
    },
  });

  try {
    const bridge = createTauriHostBridge('app');
    assert.ok(bridge !== null);
    registerHostBridge(bridge);

    await clipboardWriteText('ping -n 3 10.99.0.1');
    assert.deepEqual(calls, [
      { cmd: 'clipboard_write_text', args: { text: 'ping -n 3 10.99.0.1' } },
    ]);
    assert.equal(webCalled, false);
  } finally {
    restoreGlobals(previousBridge);
  }
});

test('移动宿主原生 clipboard_write_text 失败时回退到 navigator.clipboard.writeText', async () => {
  const previousBridge = getHostBridge();
  const webWrites = [];

  installHostWindow(async () => {
    throw new Error('当前平台未启用移动端原生剪贴板桥接');
  });
  installNavigatorClipboard({
    writeText: async (text) => {
      webWrites.push(text);
    },
  });

  try {
    const bridge = createTauriHostBridge('app');
    assert.ok(bridge !== null);
    registerHostBridge(bridge);

    await clipboardWriteText('助手回复正文');
    assert.deepEqual(webWrites, ['助手回复正文']);
  } finally {
    restoreGlobals(previousBridge);
  }
});

test('桌面宿主原生 clipboard_write_text 失败时不回退网页剪贴板', async () => {
  const previousBridge = getHostBridge();
  let webCalled = false;

  installHostWindow(async () => {
    throw new Error('写入剪贴板失败：系统剪贴板被占用');
  });
  installNavigatorClipboard({
    writeText: async () => {
      webCalled = true;
    },
  });

  try {
    const bridge = createTauriHostBridge('desktop');
    assert.ok(bridge !== null);
    registerHostBridge(bridge);

    await assert.rejects(
      () => clipboardWriteText('desktop text'),
      /写入剪贴板失败：系统剪贴板被占用/,
    );
    assert.equal(webCalled, false);
  } finally {
    restoreGlobals(previousBridge);
  }
});

test('移动宿主 clipboard_read_text 优先走原生并在失败时回退 navigator.clipboard.readText', async () => {
  const previousBridge = getHostBridge();
  let shouldFailNative = false;

  installHostWindow(async (cmd) => {
    assert.equal(cmd, 'clipboard_read_text');
    if (shouldFailNative) {
      throw new Error('原生读取不可用');
    }
    return 'native-clipboard';
  });
  installNavigatorClipboard({
    readText: async () => 'web-clipboard',
  });

  try {
    const bridge = createTauriHostBridge('app');
    assert.ok(bridge !== null);
    registerHostBridge(bridge);

    assert.equal(await clipboardReadText(), 'native-clipboard');

    shouldFailNative = true;
    assert.equal(await clipboardReadText(), 'web-clipboard');
  } finally {
    restoreGlobals(previousBridge);
  }
});

test('iOS WKWebView 在当前用户手势内同步触发网页剪贴板，不先经过异步原生 IPC', async () => {
  const previousBridge = getHostBridge();
  const order = [];
  const uaDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'userAgent');

  installHostWindow(async (cmd) => {
    order.push(`ipc:${cmd}`);
    throw new Error('当前平台未启用移动端原生剪贴板桥接');
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      clipboard: {
        writeText: async (text) => {
          order.push(`web:write:${text}`);
        },
        readText: async () => {
          order.push('web:read');
          return 'ios-text';
        },
      },
    },
  });

  try {
    const bridge = createTauriHostBridge('app');
    registerHostBridge(bridge);

    await clipboardWriteText('iOS gesture preserved');
    assert.deepEqual(order, ['web:write:iOS gesture preserved']);

    assert.equal(await clipboardReadText(), 'ios-text');
    assert.deepEqual(order, ['web:write:iOS gesture preserved', 'web:read']);
  } finally {
    if (uaDesc !== undefined) {
      Object.defineProperty(globalThis.navigator, 'userAgent', uaDesc);
    }
    restoreGlobals(previousBridge);
  }
});

test('非 Android 移动宿主首次探测不支持原生剪贴板后，后续调用直接走网页优先', async () => {
  const previousBridge = getHostBridge();
  let ipcCalls = 0;

  installHostWindow(async () => {
    ipcCalls += 1;
    throw new Error('当前平台未启用移动端原生剪贴板桥接');
  });
  installNavigatorClipboard({
    writeText: async () => {},
  });

  try {
    const bridge = createTauriHostBridge('app');
    registerHostBridge(bridge);

    await clipboardWriteText('first');
    await clipboardWriteText('second');
    assert.equal(ipcCalls, 1, '首次确认桥接未启用后，后续调用不应再跨 IPC 丢手势');
  } finally {
    restoreGlobals(previousBridge);
  }
});

test('移动宿主原生 clipboard_inspect_summary 与 clipboard_stage_image 走原生 IPC 并保留缩略图', async () => {
  const previousBridge = getHostBridge();
  const calls = [];
  installHostWindow(async (cmd) => {
    calls.push(cmd);
    if (cmd === 'clipboard_inspect_summary') {
      return {
        kind: 'image',
        fingerprint: 'abcdef0123456789',
        preview: '图片 120×80',
        sample: '',
        lineCount: 0,
        charCount: 0,
        width: 120,
        height: 80,
        thumbnailDataUrl: 'data:image/jpeg;base64,AA==',
      };
    }
    if (cmd === 'clipboard_stage_image') {
      return { name: 'clipboard.jpg', path: '/tmp/clipboard.jpg', size: 1234 };
    }
    throw new Error(`unexpected cmd: ${cmd}`);
  });

  try {
    const bridge = createTauriHostBridge('app');
    registerHostBridge(bridge);

    const summary = await clipboardInspectSummary();
    assert.equal(summary.kind, 'image');
    assert.equal(summary.thumbnailDataUrl, 'data:image/jpeg;base64,AA==');

    const staged = await clipboardStageImage();
    assert.equal(staged.name, 'clipboard.jpg');
    assert.deepEqual(calls, ['clipboard_inspect_summary', 'clipboard_stage_image']);
  } finally {
    restoreGlobals(previousBridge);
  }
});

test('Web/iOS 兜底可通过 navigator.clipboard.read 感知图片并经 attachment_stage 暂存', async () => {
  const previousBridge = getHostBridge();
  const uaDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'userAgent');
  const stageCalls = [];
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  installHostWindow(async (cmd, args) => {
    if (cmd === 'attachment_stage') {
      stageCalls.push(args);
      return { name: args.name, path: '/remote/clipboard.png', bytes: pngBytes.length };
    }
    throw new Error('当前平台未启用移动端原生剪贴板桥接');
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      clipboard: {
        read: async () => [
          {
            types: ['image/png'],
            getType: async () => new Blob([pngBytes], { type: 'image/png' }),
          },
        ],
      },
    },
  });

  try {
    const bridge = createTauriHostBridge('app');
    registerHostBridge(bridge);

    const summary = await clipboardInspectSummary();
    assert.equal(summary.kind, 'image');
    assert.ok(summary.thumbnailDataUrl?.startsWith('data:image/png;base64,'));

    const staged = await clipboardStageImage();
    assert.equal(staged.name, 'clipboard.png');
    assert.equal(stageCalls.length, 1);
    assert.equal(stageCalls[0].name, 'clipboard.png');
  } finally {
    if (uaDesc !== undefined) {
      Object.defineProperty(globalThis.navigator, 'userAgent', uaDesc);
    }
    restoreGlobals(previousBridge);
  }
});

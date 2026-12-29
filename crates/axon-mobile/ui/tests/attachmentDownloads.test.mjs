import test from 'node:test';
import assert from 'node:assert/strict';
import {
  markAttachmentDeleted,
  markAttachmentDownloaded,
  notifyAttachmentCacheCleared,
  readCachedAttachment,
  rememberPendingApkInstall,
  resetAttachmentDownloadsCache,
  subscribeAttachmentDownloads,
  takePendingApkInstall,
} from '@axon/ui-core/components/conversation/attachmentDownloads';
import {
  installUiBackRegistrar,
  registerUiBackHandler,
} from '@axon/ui-core/components/ui/backRegistry';

test('附件下载缓存支持写入、删除、全局清理通知与切档案重置', () => {
  resetAttachmentDownloadsCache();
  let notified = 0;
  const off = subscribeAttachmentDownloads(() => {
    notified += 1;
  });

  const entry = {
    remotePath: '/tmp/demo.apk',
    localPath: '/data/attachments/hash/demo.apk',
    fileName: 'demo.apk',
    mime: 'application/vnd.android.package-archive',
    sizeBytes: 1024,
    downloadedAtMs: 123,
  };

  markAttachmentDownloaded(entry.remotePath, entry);
  assert.deepEqual(readCachedAttachment(entry.remotePath), entry);
  assert.equal(notified, 1);

  notifyAttachmentCacheCleared();
  assert.equal(readCachedAttachment(entry.remotePath), null);
  assert.equal(notified, 2);

  markAttachmentDownloaded(entry.remotePath, entry);
  markAttachmentDeleted(entry.remotePath);
  assert.equal(readCachedAttachment(entry.remotePath), null);

  resetAttachmentDownloadsCache();
  assert.equal(readCachedAttachment(entry.remotePath), undefined);
  off();
});

test('APK 待续装路径读取一次即消费清空', () => {
  rememberPendingApkInstall('/tmp/app.apk');
  assert.equal(takePendingApkInstall(), '/tmp/app.apk');
  assert.equal(takePendingApkInstall(), null);
});

test('共享浮层返回注册表可正确注入并注销', () => {
  const registered = [];
  installUiBackRegistrar((handler) => {
    registered.push(handler);
    return () => {
      const idx = registered.indexOf(handler);
      if (idx >= 0) registered.splice(idx, 1);
    };
  });

  const off = registerUiBackHandler(() => true);
  assert.equal(registered.length, 1);
  assert.equal(registered[0](), true);

  off();
  assert.equal(registered.length, 0);
  installUiBackRegistrar(null);
});

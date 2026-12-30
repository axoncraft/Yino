import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachmentKindOf,
  isAbsoluteMediaPath,
  mediaKindOf,
} from '../src/components/conversation/media.ts';
import {
  clampMediaProgress,
  formatMediaDuration,
} from '../src/components/conversation/MobileMediaPlayers.tsx';
import {
  clearVideoPosterCacheForTest,
  getCachedVideoPoster,
  invalidateVideoPoster,
  posterCacheKey,
} from '../src/components/conversation/videoPosterCache.ts';

test('正文媒体按后缀分流，图片与普通文件不误判', () => {
    for (const path of ['a.mp3', 'a.wav', 'a.m4a', 'a.aac', 'a.ogg', 'a.flac', 'a.opus']) {
        assert.equal(mediaKindOf(path), 'audio', path);
    }
    for (const path of ['a.mp4', 'a.m4v', 'a.webm', 'a.mov', 'a.ogv']) {
        assert.equal(mediaKindOf(path), 'video', path);
    }
    assert.equal(mediaKindOf('a.MP4'), 'video');
    assert.equal(mediaKindOf('a.png'), null);
    assert.equal(mediaKindOf('a.jpg'), null);
    assert.equal(mediaKindOf('notes.txt'), null);
    assert.equal(mediaKindOf('README'), null);
});

test('查询串、锚点与 Windows 路径不影响媒体判定', () => {
    assert.equal(mediaKindOf('a.mp3?download=1'), 'audio');
    assert.equal(mediaKindOf('a.mp4#t=10'), 'video');
    assert.equal(mediaKindOf('C:\\media\\voice.m4a'), 'audio');
    assert.equal(mediaKindOf('/home/me/clip.webm'), 'video');
});

test('只有本机绝对路径才交给自定义协议', () => {
    assert.equal(isAbsoluteMediaPath('C:\\media\\clip.mp4'), true);
    assert.equal(isAbsoluteMediaPath('/home/me/clip.mp4'), true);
    assert.equal(isAbsoluteMediaPath('\\\\server\\share\\clip.mp4'), true);
    assert.equal(isAbsoluteMediaPath('attachments/clip.mp4'), false);
    assert.equal(isAbsoluteMediaPath('https://example.com/clip.mp4'), false);
});

test('附件后缀按白名单分流，图片与音视频不误判', () => {
    for (const path of [
        'app.apk', 'report.pdf', 'doc.docx', 'sheet.xlsx', 'slides.pptx',
        'bundle.zip', 'book.epub', 'pack.7z', 'log.gz', 'archive.tar',
        'notes.md', 'readme.txt', 'data.json', 'table.csv', 'run.log',
    ]) {
        assert.equal(attachmentKindOf(path), 'download', path);
    }
    assert.equal(attachmentKindOf('a.APK?download=1'), 'download');
    assert.equal(attachmentKindOf('C:\\build\\app.apk'), 'download');
    assert.equal(attachmentKindOf('https://example.com/report.pdf#page=2'), 'download');
    assert.equal(attachmentKindOf('a.png'), null);
    assert.equal(attachmentKindOf('a.mp4'), null);
    assert.equal(attachmentKindOf('setup.exe'), null);
    assert.equal(attachmentKindOf('README'), null);
});

test('移动端内嵌播放器时长格式化与进度夹取', () => {
    assert.equal(formatMediaDuration(0), '0:00');
    assert.equal(formatMediaDuration(Number.NaN), '0:00');
    assert.equal(formatMediaDuration(65), '1:05');
    assert.equal(formatMediaDuration(3661), '1:01:01');
    assert.equal(clampMediaProgress(5, 0), 0);
    assert.equal(clampMediaProgress(-1, 10), 0);
    assert.equal(clampMediaProgress(5, 10), 0.5);
    assert.equal(clampMediaProgress(20, 10), 1);
});

test('视频封面缓存键规范化与失效处理', () => {
    clearVideoPosterCacheForTest();
    const k1 = posterCacheKey('http://127.0.0.1:1001/media?token=a', 'C:\\clips\\demo.MP4');
    const k2 = posterCacheKey('http://127.0.0.1:2002/media?token=b', 'c:/clips/demo.mp4');
    assert.equal(k1, k2);
    assert.equal(
        posterCacheKey('https://example.com/v.mp4#t=0.5'),
        posterCacheKey('https://example.com/v.mp4'),
    );
    assert.equal(getCachedVideoPoster(k1), undefined);
    invalidateVideoPoster(k1);
    assert.equal(getCachedVideoPoster(k1), null);
});

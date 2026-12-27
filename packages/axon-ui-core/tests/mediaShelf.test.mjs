import assert from 'node:assert/strict';
import test from 'node:test';
import { groupMediaShelfLanes, shelfLaneOf } from '../src/components/conversation/media.ts';

test('shelfLaneOf classifies visual, audio and attachment destinations', () => {
  assert.equal(shelfLaneOf('C:/a/pic.PNG'), 'visual');
  assert.equal(shelfLaneOf('C:/a/ep01.mp4'), 'visual');
  assert.equal(shelfLaneOf('C:/a/voice.opus'), 'audio');
  assert.equal(shelfLaneOf('https://example.com/a.mp3?x=1#t=2'), 'audio');
  assert.equal(shelfLaneOf('C:/a/app.apk'), 'attachment');
  assert.equal(shelfLaneOf('C:/a/spec.pdf'), 'attachment');
});

test('groupMediaShelfLanes keeps first-seen lane order and item order inside each lane', () => {
  const groups = groupMediaShelfLanes([
    { destination: 'b.apk', tag: 'apk1' },
    { destination: 'a.png', tag: 'img1' },
    { destination: 'v.mp3', tag: 'aud1' },
    { destination: 'c.apk', tag: 'apk2' },
    { destination: 'b.mp4', tag: 'vid1' },
  ]);
  assert.deepEqual(
    groups.map((g) => [g.lane, g.items.map((i) => i.tag)]),
    [
      ['attachment', ['apk1', 'apk2']],
      ['visual', ['img1', 'vid1']],
      ['audio', ['aud1']],
    ],
  );
});

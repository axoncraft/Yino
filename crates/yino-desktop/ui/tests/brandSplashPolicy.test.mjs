import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_SPLASH_TIMING,
  MOBILE_SPLASH_TIMING,
  SPLASH_COOLDOWN_MS,
  resolveBrandSplashMode,
} from '../../../../packages/yino-ui-core/src/components/ui/brandSplashPolicy.ts';

test('首次启动或超过冷却期返回完整慢韵档 full', () => {
  assert.equal(
    resolveBrandSplashMode({ nowMs: 1_000_000, lastFullAtMs: null, lastVersion: null }),
    'full',
  );
  assert.equal(
    resolveBrandSplashMode({
      nowMs: SPLASH_COOLDOWN_MS + 10_000,
      lastFullAtMs: 10_000,
      lastVersion: '0.3.0',
      currentVersion: '0.3.0',
    }),
    'full',
  );
});

test('冷却期内短时重开返回轻快档 quick', () => {
  assert.equal(
    resolveBrandSplashMode({
      nowMs: 10_000 + 60_000,
      lastFullAtMs: 10_000,
      lastVersion: '0.3.0',
      currentVersion: '0.3.0',
    }),
    'quick',
  );
});

test('版本更新后首次打开无视冷却期播放 full', () => {
  assert.equal(
    resolveBrandSplashMode({
      nowMs: 10_000 + 60_000,
      lastFullAtMs: 10_000,
      lastVersion: '0.2.9',
      currentVersion: '0.3.0',
    }),
    'full',
  );
});

test('减弱动效返回 reduced，skip 返回 none', () => {
  assert.equal(
    resolveBrandSplashMode({
      nowMs: 10_000,
      lastFullAtMs: null,
      lastVersion: null,
      reducedMotion: true,
    }),
    'reduced',
  );
  assert.equal(
    resolveBrandSplashMode({
      nowMs: 10_000,
      lastFullAtMs: null,
      lastVersion: null,
      reducedMotion: true,
      skip: true,
    }),
    'none',
  );
});

test('双端时长符合定稿慢韵与轻快档预算', () => {
  assert.equal(DESKTOP_SPLASH_TIMING.full.total, 1850);
  assert.equal(DESKTOP_SPLASH_TIMING.quick.total, 1050);
  assert.equal(MOBILE_SPLASH_TIMING.full.total, 2250);
  assert.equal(MOBILE_SPLASH_TIMING.quick.total, 1350);
});

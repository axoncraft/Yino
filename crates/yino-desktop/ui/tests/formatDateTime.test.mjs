import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDateTime, formatDuration } from '../../../../packages/yino-ui-core/src/formatDateTime.ts';

test('formatDateTime returns HH:mm for same day', () => {
  const now = new Date(2026, 11, 30, 15, 45, 0).getTime();
  const earlier = new Date(2026, 11, 30, 8, 5, 0).getTime();
  assert.equal(formatDateTime(earlier, now), '08:05');
});

test('formatDateTime returns zero-padded MM/DD HH:mm for same year', () => {
  const now = new Date(2026, 11, 30, 15, 45, 0).getTime();
  const target = new Date(2026, 1, 5, 9, 3, 0).getTime();
  assert.equal(formatDateTime(target, now), '02/05 09:03');
});

test('formatDateTime returns YYYY/MM/DD for different year', () => {
  const now = new Date(2026, 11, 30, 15, 45, 0).getTime();
  const target = new Date(2025, 4, 9, 12, 0, 0).getTime();
  assert.equal(formatDateTime(target, now), '2025/05/09');
});

test('formatDateTime handles null and invalid values', () => {
  assert.equal(formatDateTime(null), '');
  assert.equal(formatDateTime(undefined), '');
  assert.equal(formatDateTime(Number.NaN), '');
});

test('formatDuration covers ms, seconds, and minutes', () => {
  assert.equal(formatDuration(0), '0ms');
  assert.equal(formatDuration(167.4), '167ms');
  assert.equal(formatDuration(12_400), '12.4s');
  assert.equal(formatDuration(120_000), '2分');
  assert.equal(formatDuration(135_000), '2分15秒');
});

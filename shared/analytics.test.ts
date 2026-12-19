import test from 'node:test';
import assert from 'node:assert/strict';
import { deltaDirection, isWeek2Repeat, isWeek3Repeat, kAnon, pctText, percentile } from './analytics';

const DAY = 86_400_000;

test('k-anonymity: groups under 5 households show as "<5"', () => {
  assert.equal(kAnon(0), '<5');
  assert.equal(kAnon(4), '<5');
  assert.equal(kAnon(5), '5');
  assert.equal(kAnon(42), '42');
});

test('percentile uses the nearest-rank method (p50 and p95)', () => {
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile([10], 50), 10);
  // 20 samples: p50 = 10th smallest, p95 = 19th smallest.
  const values = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
  assert.equal(percentile(values, 50), 100);
  assert.equal(percentile(values, 95), 190);
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
});

test('week-2 cohort maths at the boundaries (days 7 and 13)', () => {
  const first = 1_000_000_000_000;
  assert.equal(isWeek2Repeat(first, first + 6 * DAY), false, 'day 6 is week 1');
  assert.equal(isWeek2Repeat(first, first + 7 * DAY), true, 'day 7 starts week 2');
  assert.equal(isWeek2Repeat(first, first + 13 * DAY), true, 'day 13 is still week 2');
  assert.equal(isWeek2Repeat(first, first + 14 * DAY), false, 'day 14 starts week 3');
  assert.equal(isWeek3Repeat(first, first + 14 * DAY), true);
  assert.equal(isWeek3Repeat(first, first + 21 * DAY), false, 'day 21 is beyond week 3');
});

test('delta direction: cost and latency down = good, scans up = good', () => {
  assert.deepEqual(deltaDirection(0.02, 0.05, { lowerIsBetter: true }), { direction: 'down', good: true });
  assert.deepEqual(deltaDirection(0.08, 0.05, { lowerIsBetter: true }), { direction: 'up', good: false });
  assert.deepEqual(deltaDirection(120, 120, { lowerIsBetter: true }), { direction: 'flat', good: true });
  assert.deepEqual(deltaDirection(1200, 900), { direction: 'up', good: true });
  assert.deepEqual(deltaDirection(300, 1200), { direction: 'down', good: false });
});

test('percentage text respects k-anonymity', () => {
  assert.equal(pctText(2, 10), '<5');
  assert.equal(pctText(0, 10), '0%');
  assert.equal(pctText(5, 10), '50%');
  assert.equal(pctText(3, 4), '<5');
});

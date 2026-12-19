import test from 'node:test';
import assert from 'node:assert/strict';
import { rankSwaps, swapDeltaText, swapsAllowed, visibleSwaps, type SwapCandidate } from './swaps';
import type { VerdictStatus } from './foodVerdict';

function candidate(patch: Partial<SwapCandidate> = {}): SwapCandidate {
  const verdicts: VerdictStatus[] = ['green', 'green'];
  return { barcode: '1', name: 'Candidate', brand: null, verdicts, ...patch };
}

test('a sponsored product that fails the rules is never shown', () => {
  const original: VerdictStatus[] = ['amber', 'green'];
  const sponsoredBad = candidate({ barcode: '2', name: 'Sponsored but salty', verdicts: ['red', 'green'], sponsored: true });
  const sponsoredGood = candidate({ barcode: '3', name: 'Sponsored and fine', verdicts: ['amber', 'green'], sponsored: true });
  const plain = candidate({ barcode: '4', name: 'Plain' });
  const shown = visibleSwaps(original, [sponsoredBad, sponsoredGood, plain]);
  assert.deepEqual(shown.map((c) => c.barcode), ['3', '4']);
  assert.ok(shown.every((c) => c.barcode !== '2'));
});

test('sponsored never helps a candidate qualify', () => {
  const original: VerdictStatus[] = ['amber'];
  assert.equal(visibleSwaps(original, [candidate({ verdicts: ['red'], sponsored: true })]).length, 0);
  assert.equal(visibleSwaps(original, [candidate({ verdicts: ['green'], sponsored: true })]).length, 1);
});

test('swaps are blocked when anyone is cant_verify or mismatch', () => {
  assert.equal(swapsAllowed(['amber', 'green']), true);
  assert.equal(swapsAllowed(['amber', 'cant_verify']), false);
  assert.equal(swapsAllowed(['mismatch']), false);
});

test('a candidate that improves nobody is dropped (no_data to no_data is not a swap)', () => {
  const original: VerdictStatus[] = ['no_data', 'amber'];
  const same = candidate({ barcode: 'same', verdicts: ['no_data', 'amber'] });
  const better = candidate({ barcode: 'better', verdicts: ['green', 'green'] });
  assert.deepEqual(rankSwaps(original, [same, better]).map((c) => c.barcode), ['better']);
});

test('ranking: better household status first, then more profiles improved', () => {
  const original: VerdictStatus[] = ['red', 'amber'];
  const oneProfile = candidate({ barcode: 'one', verdicts: ['green', 'amber'] });
  const allGreen = candidate({ barcode: 'all', verdicts: ['green', 'green'] });
  const redToAmber = candidate({ barcode: 'red-amber', verdicts: ['amber', 'amber'] });
  const ranked = rankSwaps(original, [oneProfile, redToAmber, allGreen]);
  assert.deepEqual(ranked.map((c) => c.barcode), ['all', 'one', 'red-amber']);
  assert.equal(ranked[0].improved, 2);
});

test('sponsored reorders only within an equal rank, and only when enabled', () => {
  const original: VerdictStatus[] = ['red', 'red'];
  const plainA = candidate({ barcode: 'plain-a', verdicts: ['green', 'green'] });
  const sponsored = candidate({ barcode: 'sponsored', verdicts: ['green', 'green'], sponsored: true });
  const lowerRank = candidate({ barcode: 'lower', verdicts: ['amber', 'green'] });

  const off = rankSwaps(original, [plainA, lowerRank, sponsored], { sponsoredEnabled: false });
  assert.deepEqual(off.map((c) => c.barcode), ['plain-a', 'sponsored', 'lower']);

  const on = rankSwaps(original, [plainA, lowerRank, sponsored], { sponsoredEnabled: true });
  // Sponsored moves ahead of the equal-rank plain candidate, never above a better rank.
  assert.deepEqual(on.map((c) => c.barcode), ['sponsored', 'plain-a', 'lower']);
});

test('delta text names the deciding (strictest) nutrient the swap lowers', () => {
  const readings = [
    { nutrient: 'fat', value: 19, band: 'green' },
    { nutrient: 'sugars', value: 7, band: 'amber' },
    { nutrient: 'salt', value: 2, band: 'red' },
  ];
  // Salt is the strictest band and drops from 2.0 g to 0.74 g: -63%.
  assert.equal(swapDeltaText(readings, { salt: 0.74, sugars: 6, fat: 5 }), '-63% salt');
});

test('delta text falls back to the next strictest nutrient when the first does not drop', () => {
  const readings = [
    { nutrient: 'salt', value: 2, band: 'red' },
    { nutrient: 'sugars', value: 10, band: 'amber' },
  ];
  assert.equal(swapDeltaText(readings, { salt: 2.4, sugars: 5 }), '-50% sugars');
});

test('delta text is null when the swap lowers nothing', () => {
  const readings = [{ nutrient: 'salt', value: 1, band: 'amber' }];
  assert.equal(swapDeltaText(readings, { salt: 1.2 }), null);
  assert.equal(swapDeltaText(readings, {}), null);
});

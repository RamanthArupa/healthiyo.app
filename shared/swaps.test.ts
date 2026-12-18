import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleSwaps, type SwapCandidate } from './swaps';
import type { VerdictStatus } from './foodVerdict';

function candidate(patch: Partial<SwapCandidate> = {}): SwapCandidate {
  const verdicts: VerdictStatus[] = ['green', 'green'];
  return { barcode: '1', name: 'Candidate', verdicts, ...patch };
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

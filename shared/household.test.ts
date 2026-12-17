import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHousehold, isStricter, swapQualifies } from './household';
import type { VerdictStatus } from './foodVerdict';

const v = (status: VerdictStatus, reason: string = status) => ({ status, reason });
const people = [
  { id: '1', label: 'Me' },
  { id: '2', label: 'Dad' },
  { id: '3', label: 'Son' },
];

test('strictness order: mismatch, no data, red, cant verify, amber, green', () => {
  const order: VerdictStatus[] = ['mismatch', 'no_data', 'red', 'cant_verify', 'amber', 'green'];
  for (let i = 0; i < order.length; i++) {
    assert.equal(isStricter(order[i], order[i + 1] ?? 'green'), i < order.length - 1);
  }
  assert.equal(isStricter('red', 'red'), false);
});

test('headline shows the strictest card and names that person', () => {
  const view = buildHousehold(people, (p) =>
    p.label === 'Son' ? v('red', 'milk') : p.label === 'Dad' ? v('amber', 'sugar') : v('green'),
  );
  assert.ok(view);
  assert.equal(view.strictest.status, 'red');
  assert.equal(view.subject, 'Son');
  assert.equal(view.headline, 'Red for Son');
  assert.equal(view.cards.length, 3);
});

test('on a tie the first profile is named', () => {
  const view = buildHousehold(people, (p) =>
    p.label === 'Dad' || p.label === 'Son' ? v('red', 'x') : v('green'),
  );
  assert.ok(view);
  assert.equal(view.subject, 'Dad');
  assert.equal(view.headline, 'Red for Dad');
});

test('if everyone has the same verdict the headline says everyone', () => {
  const view = buildHousehold(people, () => v('green'));
  assert.ok(view);
  assert.equal(view.everyoneSame, true);
  assert.equal(view.subject, 'everyone');
  assert.equal(view.headline, 'Green for everyone');
});

test('no data beats red and cant_verify beats amber', () => {
  const a = buildHousehold(people, (p) => (p.label === 'Me' ? v('red') : p.label === 'Dad' ? v('no_data') : v('green')));
  assert.equal(a?.strictest.status, 'no_data');
  const b = buildHousehold(people, (p) => (p.label === 'Me' ? v('amber') : p.label === 'Dad' ? v('cant_verify') : v('green')));
  assert.equal(b?.strictest.status, 'cant_verify');
});

test('empty profile list returns null', () => {
  assert.equal(buildHousehold([], () => v('green')), null);
});

test('swap rule: nobody gets red or cant verify and nobody gets worse off', () => {
  assert.equal(swapQualifies(['red', 'amber', 'green'], ['amber', 'green', 'green']), true);
  assert.equal(swapQualifies(['green', 'amber'], ['green', 'amber']), true);
  assert.equal(swapQualifies(['green', 'amber'], ['green', 'green']), true);
  // candidate gives someone red
  assert.equal(swapQualifies(['red', 'green'], ['red', 'red']), false);
  // candidate gives someone cant_verify
  assert.equal(swapQualifies(['red', 'green'], ['red', 'cant_verify']), false);
  // someone worse off than original
  assert.equal(swapQualifies(['green', 'green'], ['green', 'amber']), false);
  assert.equal(swapQualifies(['amber', 'green'], ['green', 'no_data']), false);
});

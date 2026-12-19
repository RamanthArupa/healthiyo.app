import test from 'node:test';
import assert from 'node:assert/strict';
import { PACKS, SIGNUP_CREDITS, MONTHLY_CREDITS, creditReasonWords, decideScanGate, labelNameKey, labelScanRef, packById, scanRef } from './credits';
import { RateLimiter } from './rateLimit';

test('free credits and packs match the brief', () => {
  assert.equal(SIGNUP_CREDITS, 20);
  assert.equal(MONTHLY_CREDITS, 5);
  assert.deepEqual(
    PACKS.map((p) => [p.id, p.credits, p.amount]),
    [
      ['pack_60', 60, 499],
      ['pack_200', 200, 999],
      ['pack_500', 500, 1999],
    ],
  );
  assert.equal(packById('pack_200')?.credits, 200);
  assert.equal(packById('nope'), undefined);
});

test('scan ref uses the UTC hour', () => {
  const date = new Date('2026-12-17T21:45:12Z');
  assert.equal(scanRef('3017620422003', date), 'scan:3017620422003:2026-12-17T21');
  assert.equal(scanRef('  Oat  Drink ', date), 'scan:oat drink:2026-12-17T21');
  // same product, same hour -> same ref
  assert.equal(scanRef('12345678', new Date('2026-12-17T21:01:00Z')), scanRef('12345678', new Date('2026-12-17T21:59:59Z')));
  // next hour -> new ref
  assert.notEqual(scanRef('12345678', new Date('2026-12-17T21:59:59Z')), scanRef('12345678', new Date('2026-12-17T22:00:00Z')));
});

test('label name key keeps letters and digits only, lowercased', () => {
  assert.equal(labelNameKey('Oat Drink - Original!'), 'oatdrinkoriginal');
  assert.equal(labelNameKey('Chips au sel & poivre 200 g'), 'chipsauselpoivre200g');
});

test('a slightly different model reading of the same name gives the same key', () => {
  assert.equal(labelNameKey('Coca-Cola Original'), labelNameKey('coca cola  original.'));
  assert.equal(labelNameKey('Gout Bacon · Tuc'), labelNameKey('gout bacon tuc'));
});

test('label ref uses the barcode when passed, else the normalised name', () => {
  const date = new Date('2026-12-19T10:30:00Z');
  // Barcode passed: same ref as a barcode scan of that product this hour.
  assert.equal(labelScanRef('5410041143508', 'Oat Drink - Original', date), scanRef('5410041143508', date));
  // No barcode: the letters-and-digits name key.
  assert.equal(labelScanRef(null, 'Oat Drink - Original!', date), scanRef('oatdrinkoriginal', date));
  assert.equal(labelScanRef('', 'Oat Drink - Original!', date), scanRef('oatdrinkoriginal', date));
});

test('gate: already paid and paid unlock the full result', () => {
  assert.deepEqual(decideScanGate({ status: 'already_paid', balance: 3 }, false), {
    unlocked: true,
    reason: 'already_paid',
    balance: 3,
  });
  assert.deepEqual(decideScanGate({ status: 'paid', balance: 4 }, false), {
    unlocked: true,
    reason: 'paid',
    balance: 4,
  });
});

test('gate: red is never hidden when credits are gone', () => {
  assert.deepEqual(decideScanGate({ status: 'insufficient', balance: 0 }, true), {
    unlocked: true,
    reason: 'free_red',
    balance: 0,
  });
  assert.deepEqual(decideScanGate({ status: 'insufficient', balance: 0 }, false), {
    unlocked: false,
    reason: 'locked',
    balance: 0,
  });
});

test('rate limiter allows up to the limit per key and resets after the window', () => {
  let now = 1000;
  const limiter = new RateLimiter(3, 60_000, () => now);
  assert.equal(limiter.consume('a'), true);
  assert.equal(limiter.consume('a'), true);
  assert.equal(limiter.consume('a'), true);
  assert.equal(limiter.consume('a'), false);
  // another user is unaffected
  assert.equal(limiter.consume('b'), true);
  now += 60_000;
  assert.equal(limiter.consume('a'), true);
});

test('credit ledger reasons map to plain words', () => {
  assert.equal(creditReasonWords('signup'), 'Sign-up bonus');
  assert.equal(creditReasonWords('monthly'), 'Monthly free');
  assert.equal(creditReasonWords('scan'), 'Scan');
  assert.equal(creditReasonWords('menu_unlock'), 'Menu check');
  assert.equal(creditReasonWords('purchase'), 'Purchase');
  assert.equal(creditReasonWords('refund'), 'Refund');
  assert.equal(creditReasonWords('adjust'), 'Adjustment');
  assert.equal(creditReasonWords('something_new'), 'something_new');
});

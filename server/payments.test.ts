import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentMatchesOrder } from './payments';

const order = { amount: 499, currency: 'USD' };

test('webhook payment matches the stored order on amount and currency', () => {
  assert.equal(paymentMatchesOrder({ amount: 499, currency: 'USD' }, order), true);
  assert.equal(paymentMatchesOrder({ amount: 499, currency: 'usd' }, order), true);
});

test('a different amount or currency never matches', () => {
  assert.equal(paymentMatchesOrder({ amount: 1, currency: 'USD' }, order), false);
  assert.equal(paymentMatchesOrder({ amount: 499, currency: 'INR' }, order), false);
  assert.equal(paymentMatchesOrder({}, order), false);
  assert.equal(paymentMatchesOrder({ amount: 499 }, order), false);
});

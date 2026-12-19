import test from 'node:test';
import assert from 'node:assert/strict';
import { fallbackAfterPhoto, fallbackAfterVerdict } from './scanFlow';

test('a photo with no readable code triggers the label fallback', () => {
  assert.equal(fallbackAfterPhoto(null), 'no_code');
  assert.equal(fallbackAfterPhoto(''), 'no_code');
  assert.equal(fallbackAfterPhoto('   '), 'no_code');
  assert.equal(fallbackAfterPhoto('5012345678900'), null);
  assert.equal(fallbackAfterPhoto('https://www.healthiyo.com/m/demomenu01'), null);
});

test('every profile no_data or cant_verify triggers the label fallback', () => {
  assert.equal(fallbackAfterVerdict(['no_data']), 'no_ingredients');
  assert.equal(fallbackAfterVerdict(['no_data', 'cant_verify']), 'no_ingredients');
  assert.equal(fallbackAfterVerdict(['cant_verify', 'cant_verify', 'no_data']), 'no_ingredients');
});

test('a found product with real verdicts does not trigger the fallback', () => {
  assert.equal(fallbackAfterVerdict(['green', 'no_data']), null);
  assert.equal(fallbackAfterVerdict(['red', 'amber', 'green']), null);
  assert.equal(fallbackAfterVerdict(['cant_verify', 'amber']), null);
  assert.equal(fallbackAfterVerdict(['mismatch']), null);
  assert.equal(fallbackAfterVerdict([]), null);
  assert.equal(fallbackAfterVerdict(null), null);
});

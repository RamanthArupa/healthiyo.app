import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldPlayBurst } from './motion';

test('burst plays only when every profile is green', () => {
  assert.equal(shouldPlayBurst(['green']), true);
  assert.equal(shouldPlayBurst(['green', 'green', 'green']), true);
});

test('burst never plays for red, amber, cant_verify, no_data or mismatch', () => {
  for (const status of ['red', 'amber', 'cant_verify', 'no_data', 'mismatch']) {
    assert.equal(shouldPlayBurst([status]), false, status);
    assert.equal(shouldPlayBurst(['green', status]), false, `green + ${status}`);
  }
  assert.equal(shouldPlayBurst([]), false);
});

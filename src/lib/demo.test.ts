import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldShowDemo } from './demo';

test('first open shows the demo card', () => {
  assert.equal(shouldShowDemo({ hiddenThisSession: false, doneForGood: false }), true);
});

test('any action on the Scan home hides it for the session', () => {
  assert.equal(shouldShowDemo({ hiddenThisSession: true, doneForGood: false }), false);
});

test('demo opened or a first real scan done hides it for good', () => {
  assert.equal(shouldShowDemo({ hiddenThisSession: false, doneForGood: true }), false);
  assert.equal(shouldShowDemo({ hiddenThisSession: true, doneForGood: true }), false);
});

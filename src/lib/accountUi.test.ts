import test from 'node:test';
import assert from 'node:assert/strict';
import { signOutFlowFor } from './accountUi';

test('guest sign-out shows the warning path', () => {
  assert.equal(signOutFlowFor(true), 'guest-warning');
});

test('saved accounts get the simple confirm path', () => {
  assert.equal(signOutFlowFor(false), 'confirm');
});

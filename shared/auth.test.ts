import test from 'node:test';
import assert from 'node:assert/strict';
import { isIdentityTakenError } from './auth';

test('identity already exists errors are recognised by code or message', () => {
  assert.equal(isIdentityTakenError({ code: 'identity_already_exists', message: 'Identity is already linked to another user' }), true);
  assert.equal(isIdentityTakenError({ code: 'user_already_exists', message: 'A user with this email address has already been registered' }), true);
  assert.equal(isIdentityTakenError({ code: 'email_exists' }), true);
  assert.equal(isIdentityTakenError({ message: 'A user with this email address has already been registered' }), true);
  assert.equal(isIdentityTakenError({ message: 'Identity is already linked to another user' }), true);
});

test('other errors are not treated as an existing account', () => {
  assert.equal(isIdentityTakenError({ code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' }), false);
  assert.equal(isIdentityTakenError({ message: 'Manual linking is disabled' }), false);
  assert.equal(isIdentityTakenError(null), false);
  assert.equal(isIdentityTakenError(new Error('Failed to fetch')), false);
});

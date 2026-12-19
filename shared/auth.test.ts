import test from 'node:test';
import assert from 'node:assert/strict';
import { authErrorLine, authErrorMessage, isIdentityTakenError, maskEmail, sanitizeOtpCode } from './auth';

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

test('OTP code input keeps digits only, at most 6', () => {
  assert.equal(sanitizeOtpCode('12 34-56'), '123456');
  assert.equal(sanitizeOtpCode('abc1234567'), '123456');
  assert.equal(sanitizeOtpCode(''), '');
  assert.equal(sanitizeOtpCode('12a'), '12');
});

test('auth errors map to one plain sentence', () => {
  assert.equal(authErrorMessage({ code: 'user_already_exists' }), 'That email already has an account. Sign in instead.');
  assert.equal(authErrorMessage({ code: 'otp_expired', message: 'Token has expired or is invalid' }), 'That code is wrong or has expired. Send a new one.');
  assert.equal(authErrorMessage({ message: 'Invalid OTP' }), 'That code is wrong or has expired. Send a new one.');
  assert.equal(authErrorMessage({ code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' }), 'Too many attempts. Wait a minute and try again.');
  assert.equal(authErrorMessage({ code: 'email_address_invalid', message: 'Email address "x" is invalid' }), 'That email address looks wrong. Check it and try again.');
  assert.equal(authErrorMessage({ message: 'Failed to fetch' }), 'Failed to fetch');
  assert.equal(authErrorMessage(null), 'Something went wrong. Try again.');
});

test('auth error line appends the Supabase code; maskEmail hides the local part', () => {
  assert.equal(authErrorLine({ code: 'otp_expired', message: 'Token has expired' }), 'That code is wrong or has expired. Send a new one. (otp_expired)');
  assert.equal(authErrorLine({ message: 'Failed to fetch' }), 'Failed to fetch');
  assert.equal(maskEmail('anita@gmail.com'), 'a***@gmail.com');
  assert.equal(maskEmail('x@y.co'), 'x***@y.co');
});

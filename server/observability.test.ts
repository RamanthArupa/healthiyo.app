import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerHash, routeTemplate, errorCodeFor, ERROR_MESSAGES } from './observability';

test('owner hashing: stable, salted, never the raw id', () => {
  const a = ownerHash('user-123');
  assert.equal(a, ownerHash('user-123'), 'stable for the same id');
  assert.equal(a.length, 64, 'sha256 hex');
  assert.notEqual(a, 'user-123', 'never the raw id');
  const prevSalt = process.env.OBS_SALT;
  process.env.OBS_SALT = 'pepper';
  try {
    assert.notEqual(ownerHash('user-123'), a, 'salt changes the hash');
    assert.equal(ownerHash('user-123'), ownerHash('user-123'), 'stable with the salt');
  } finally {
    if (prevSalt === undefined) delete process.env.OBS_SALT;
    else process.env.OBS_SALT = prevSalt;
  }
});

test('route templates collapse ids and barcodes; error codes map to fixed messages', () => {
  assert.equal(routeTemplate('/api/scan/5410041143508'), '/api/scan/:param');
  assert.equal(routeTemplate('/api/label/read'), '/api/label/read');
  assert.equal(routeTemplate('/api/reactions/3f2b8a10-1234'), '/api/reactions/:param');
  assert.equal(errorCodeFor(429), 'http_429');
  assert.equal(ERROR_MESSAGES['http_429'], 'Too many requests, slow down');
  assert.equal(ERROR_MESSAGES['http_500'], 'Something went wrong on our side');
});

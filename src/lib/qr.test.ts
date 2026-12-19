import test from 'node:test';
import assert from 'node:assert/strict';
import { menuSlugFromQr } from './qr';

const ORIGIN = 'https://www.healthiyo.com';

test('own-origin /m/<slug> URLs open the menu', () => {
  assert.equal(menuSlugFromQr('https://www.healthiyo.com/m/abcdefghij', ORIGIN), 'abcdefghij');
  assert.equal(menuSlugFromQr('/m/demomenu01', ORIGIN), 'demomenu01');
  assert.equal(menuSlugFromQr('  https://www.healthiyo.com/m/0123456789  ', ORIGIN), '0123456789');
});

test('other hosts are rejected', () => {
  assert.equal(menuSlugFromQr('https://evil.example/m/abcdefghij', ORIGIN), null);
  assert.equal(menuSlugFromQr('https://healthiyo.com/m/abcdefghij', ORIGIN), null); // different host
  assert.equal(menuSlugFromQr('https://www.healthiyo.com.evil.example/m/abcdefghij', ORIGIN), null);
  assert.equal(menuSlugFromQr('//evil.example/m/abcdefghij', ORIGIN), null);
});

test('http on an https origin, and other schemes, are rejected', () => {
  assert.equal(menuSlugFromQr('http://www.healthiyo.com/m/abcdefghij', ORIGIN), null);
  assert.equal(menuSlugFromQr('javascript:alert(1)', ORIGIN), null);
  assert.equal(menuSlugFromQr('javascript:https://www.healthiyo.com/m/abcdefghij', ORIGIN), null);
  assert.equal(menuSlugFromQr('data:text/html,<script>alert(1)</script>', ORIGIN), null);
  assert.equal(menuSlugFromQr('mailto:hello@healthiyo.com', ORIGIN), null);
});

test('extra path segments and malformed slugs are rejected', () => {
  assert.equal(menuSlugFromQr('https://www.healthiyo.com/m/abcdefghij/extra', ORIGIN), null);
  assert.equal(menuSlugFromQr('https://www.healthiyo.com/m/abcdefghij/', ORIGIN), null);
  assert.equal(menuSlugFromQr('https://www.healthiyo.com/m/short', ORIGIN), null);
  assert.equal(menuSlugFromQr('https://www.healthiyo.com/m/ABCDEFGHIJ', ORIGIN), null);
  assert.equal(menuSlugFromQr('https://www.healthiyo.com/m/abcdefghij-more', ORIGIN), null);
  assert.equal(menuSlugFromQr('https://www.healthiyo.com/p/abcdefghij', ORIGIN), null);
  assert.equal(menuSlugFromQr('https://user@www.healthiyo.com/m/abcdefghij', ORIGIN), null);
  assert.equal(menuSlugFromQr('', ORIGIN), null);
  assert.equal(menuSlugFromQr('5012345678900', ORIGIN), null);
});

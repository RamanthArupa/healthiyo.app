import test from 'node:test';
import assert from 'node:assert/strict';
import { TABS, goBuyCreditsTarget } from './tabs';

test('the fourth tab is Account for everyone (id account, never save)', () => {
  assert.deepEqual(
    TABS.map((t) => t.id),
    ['scan', 'history', 'profiles', 'account'],
  );
  assert.equal(TABS[3].label, 'Account');
  assert.ok(!TABS.some((t) => (t.id as string) === 'save'));
});

test('goBuyCredits still points at the Account tab', () => {
  const target = goBuyCreditsTarget();
  assert.equal(target, 'account');
  assert.ok(TABS.some((t) => t.id === target), 'the target is a real tab id');
});

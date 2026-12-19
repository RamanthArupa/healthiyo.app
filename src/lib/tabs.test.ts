import test from 'node:test';
import assert from 'node:assert/strict';
import { TABS, goBuyCreditsTarget, initialTabFor, tabShouldRender } from './tabs';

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

test('the current tab always renders, even before it is marked visited', () => {
  assert.equal(tabShouldRender(new Set(), 'scan', 'scan'), true);
  assert.equal(tabShouldRender(new Set(['profiles']), 'scan', 'scan'), true);
  assert.equal(tabShouldRender(new Set(['profiles']), 'scan', 'history'), false);
  assert.equal(tabShouldRender(new Set(['profiles', 'history']), 'scan', 'history'), true);
  assert.equal(tabShouldRender(['account'], 'account', 'account'), true);
});

test('boot tab: Scan with a profile, Profiles without', () => {
  assert.equal(initialTabFor(0), 'profiles');
  assert.equal(initialTabFor(1), 'scan');
  assert.equal(initialTabFor(4), 'scan');
});

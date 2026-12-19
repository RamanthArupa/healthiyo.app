import test from 'node:test';
import assert from 'node:assert/strict';
import { clearOnboardingDraft, emptyDraft, loadOnboardingDraft, saveOnboardingDraft } from './onboardingDraft';

// Minimal sessionStorage for node (the draft store only touches window.sessionStorage).
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  sessionStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
};

test('onboarding draft: save, restore, discard', () => {
  clearOnboardingDraft();
  assert.equal(loadOnboardingDraft(), null);

  const draft = { ...emptyDraft(), label: 'Me', isSelf: true, step: 2 };
  draft.data = { ...draft.data, ageBand: 'adult_30_44', sex: 'female', notes: 'half typed' };
  saveOnboardingDraft(draft);

  const restored = loadOnboardingDraft();
  assert.ok(restored);
  assert.equal(restored?.label, 'Me');
  assert.equal(restored?.isSelf, true);
  assert.equal(restored?.step, 2);
  assert.equal(restored?.data.ageBand, 'adult_30_44');
  assert.equal(restored?.data.sex, 'female');
  assert.equal(restored?.data.notes, 'half typed');

  clearOnboardingDraft();
  assert.equal(loadOnboardingDraft(), null);
});

test('onboarding draft ignores corrupt or invalid stored data', () => {
  store.set('healthiyo.onboarding.draft', '{not json');
  assert.equal(loadOnboardingDraft(), null);
  store.set('healthiyo.onboarding.draft', JSON.stringify({ label: 'x', step: 1, data: { ageBand: 'nope' } }));
  assert.equal(loadOnboardingDraft(), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createNavStack, type LayerEntry, type NavEnv } from './nav';

/** Fake browser history with push/replace/back and popstate listeners. */
function fakeEnv() {
  const entries: unknown[] = [null];
  let index = 0;
  const listeners = new Set<() => void>();
  const env: NavEnv = {
    pushState: (d) => {
      entries.splice(index + 1);
      entries.push(d);
      index += 1;
    },
    replaceState: (d) => {
      entries[index] = d;
    },
    back: () => {
      if (index > 0) index -= 1;
      listeners.forEach((l) => l());
    },
    getState: () => entries[index],
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return { env, entries, getIndex: () => index };
}

test('opening a layer pushes history; Back closes the topmost layer', () => {
  const { env, getIndex } = fakeEnv();
  const nav = createNavStack(env);
  let closed = 0;
  nav.push({ id: 'result', kind: 'screen', onClose: () => closed++ });
  assert.equal(getIndex(), 1);
  assert.equal(nav.top()?.id, 'result');

  env.back(); // browser / Android Back
  assert.equal(closed, 1);
  assert.equal(nav.top(), null);
  assert.equal(getIndex(), 0);
});

test('our own close button goes through history.back and closes the layer', () => {
  const { env } = fakeEnv();
  const nav = createNavStack(env);
  let closed = 0;
  nav.push({ id: 'label', kind: 'screen', onClose: () => closed++ });
  nav.requestClose('label');
  assert.equal(closed, 1);
  assert.equal(nav.layers().length, 0);
});

test('sheets and dialogs close before the screen under them', () => {
  const { env } = fakeEnv();
  const nav = createNavStack(env);
  const order: string[] = [];
  nav.push({ id: 'result', kind: 'screen', onClose: () => order.push('result') });
  nav.push({ id: 'share', kind: 'sheet', onClose: () => order.push('share') });
  nav.push({ id: 'photo', kind: 'sheet', onClose: () => order.push('photo') });

  env.back();
  assert.deepEqual(order, ['photo']);
  env.back();
  assert.deepEqual(order, ['photo', 'share']);
  env.back();
  assert.deepEqual(order, ['photo', 'share', 'result']);
  assert.equal(nav.layers().length, 0);
});

test('a dirty layer asks "Discard changes?" before closing', () => {
  const { env, getIndex } = fakeEnv();
  const nav = createNavStack(env);
  let closed = 0;
  let dirty = true;
  nav.push({ id: 'onboarding', kind: 'screen', onClose: () => closed++, isDirty: () => dirty });

  env.back();
  // Not closed; the history entry is restored and a discard prompt is pending.
  assert.equal(closed, 0);
  assert.equal(nav.pendingDiscard()?.id, 'onboarding');
  assert.equal(getIndex(), 1);
  assert.equal(nav.top()?.id, 'onboarding');

  // Keep editing: the layer stays, nothing changes.
  nav.keepEditing();
  assert.equal(nav.pendingDiscard(), null);
  assert.equal(nav.top()?.id, 'onboarding');

  // Back again, then Discard: it closes.
  env.back();
  assert.equal(nav.pendingDiscard()?.id, 'onboarding');
  nav.discard();
  assert.equal(closed, 1);
  assert.equal(nav.top(), null);
  assert.equal(getIndex(), 0);
});

test('a clean layer closes straight away even when isDirty is provided', () => {
  const { env } = fakeEnv();
  const nav = createNavStack(env);
  let closed = 0;
  nav.push({ id: 'sheet', kind: 'sheet', onClose: () => closed++, isDirty: () => false });
  env.back();
  assert.equal(closed, 1);
  assert.equal(nav.pendingDiscard(), null);
});

test('a deep link opened directly has the Scan home pushed under it on first load', () => {
  const { env, entries, getIndex } = fakeEnv();
  const nav = createNavStack(env);
  let closed = 0;
  nav.ensureBackUnderDeepLink('deep-link', () => closed++);
  // History: [scan-home, deep-link]
  assert.deepEqual(entries, [{ healthiyoLayer: 'scan-home' }, { healthiyoLayer: 'deep-link' }]);
  assert.equal(getIndex(), 1);

  // Back closes the deep link and lands on the Scan home entry (does not leave the app).
  env.back();
  assert.equal(closed, 1);
  assert.equal(getIndex(), 0);
  assert.deepEqual(entries[getIndex()], { healthiyoLayer: 'scan-home' });
});

test('deep link base is not pushed again when history already has a layer state', () => {
  const { env, entries } = fakeEnv();
  const nav = createNavStack(env);
  nav.push({ id: 'result', kind: 'screen', onClose: () => {} });
  const before = entries.length;
  nav.ensureBackUnderDeepLink('deep-link', () => {});
  assert.equal(entries.length, before);
  assert.equal(nav.hasLayer('deep-link'), false);
});

test('requestClose A then push B before popstate: popstate closes A, B stays open', () => {
  // A fake env whose back() delivers popstate asynchronously.
  const entries: unknown[] = [null];
  let index = 0;
  const listeners = new Set<() => void>();
  const box: { run: (() => void) | null } = { run: null };
  const env: NavEnv = {
    pushState: (d) => {
      entries.splice(index + 1);
      entries.push(d);
      index += 1;
    },
    replaceState: (d) => {
      entries[index] = d;
    },
    back: () => {
      box.run = () => {
        if (index > 0) index -= 1;
        listeners.forEach((l) => l());
      };
    },
    getState: () => entries[index],
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const nav = createNavStack(env);
  const order: string[] = [];
  nav.push({ id: 'A', kind: 'sheet', onClose: () => order.push('A') });
  nav.requestClose('A'); // back() queued, popstate not delivered yet
  nav.push({ id: 'B', kind: 'sheet', onClose: () => order.push('B') });
  box.run?.(); // the late popstate arrives
  assert.deepEqual(order, ['A']);
  assert.deepEqual(nav.layers().map((l) => l.id), ['B']);
  assert.equal(nav.top()?.id, 'B');
});

test('browser Back still closes only the top layer', () => {
  const { env } = fakeEnv();
  const nav = createNavStack(env);
  const order: string[] = [];
  nav.push({ id: 'A', kind: 'screen', onClose: () => order.push('A') });
  nav.push({ id: 'B', kind: 'sheet', onClose: () => order.push('B') });
  env.back();
  assert.deepEqual(order, ['B']);
  assert.deepEqual(nav.layers().map((l) => l.id), ['A']);
});

test('a dirty layer closed with skipGuard shows no discard prompt; browser Back still asks', () => {
  const { env } = fakeEnv();
  const nav = createNavStack(env);
  let closed = 0;
  const dirty: LayerEntry = { id: 'form', kind: 'screen', onClose: () => closed++, isDirty: () => true };
  nav.push(dirty);

  // (a) saved/programmatic close: skipGuard -> no prompt, closes straight away.
  nav.requestClose('form', { skipGuard: true });
  assert.equal(closed, 1);
  assert.equal(nav.pendingDiscard(), null);
  assert.equal(nav.layers().length, 0);

  // (b) browser Back on a dirty layer -> discard prompt.
  nav.push(dirty);
  env.back();
  assert.equal(closed, 1);
  assert.equal(nav.pendingDiscard()?.id, 'form');
  nav.discard();
  assert.equal(closed, 2);
});

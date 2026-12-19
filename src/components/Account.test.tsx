import './testDom';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from '@supabase/supabase-js';
import Account, { type AccountServices } from './Account';
import Toast from './Toast';
import { dismissToast, currentToast } from '../lib/toast';
import { emptyProfileData } from '../../shared/profile';
import type { ProfileRow } from '../lib/profiles';

const guest = { id: 'u1', email: null, is_anonymous: true, app_metadata: {}, identities: [] } as unknown as User;
const saved = { id: 'u1', email: 'anita@gmail.com', is_anonymous: false, app_metadata: { provider: 'email' }, identities: [{ provider: 'email' }] } as unknown as User;

function makeServices() {
  const calls: [string, ...unknown[]][] = [];
  const auth = {
    updateUser: async (args: unknown) => {
      calls.push(['updateUser', args]);
      return { data: {}, error: null };
    },
    signInWithOtp: async (args: unknown) => {
      calls.push(['signInWithOtp', args]);
      return { data: {}, error: null };
    },
    verifyOtp: async (args: unknown) => {
      calls.push(['verifyOtp', args]);
      return { data: {}, error: null };
    },
    signOut: async (args: unknown) => {
      calls.push(['signOut', args]);
      return { error: null };
    },
    linkIdentity: async () => ({ data: { url: 'https://accounts.google.com/x' }, error: null }),
    signInWithOAuth: async () => ({ data: { url: 'https://accounts.google.com/x' }, error: null }),
  };
  const services: AccountServices = {
    supabase: { auth } as unknown as AccountServices['supabase'],
    ensureUser: (async () => {
      calls.push(['ensureUser']);
      return guest;
    }) as AccountServices['ensureUser'],
    api: (async (path: string, init?: RequestInit) => {
      calls.push(['api', path, init?.method]);
      return new Response('{}', { status: 200 }) as unknown as Response;
    }) as AccountServices['api'],
    clearHistory: (async () => {
      calls.push(['api', '/api/history', 'DELETE']);
    }) as AccountServices['clearHistory'],
    listMenus: (async () => []) as AccountServices['listMenus'],
  };
  return { services, calls };
}

function renderAccount(user: User, services: AccountServices, selfProfile: ProfileRow | null = null) {
  return render(
    <>
      <Account
        user={user}
        credits={12}
        profilesCount={2}
        onCreditsChanged={() => {}}
        onAccountSwitched={() => {}}
        onGoProfiles={() => {}}
        onVoiceSetup={() => {}}
        onHistoryCleared={() => {}}
        onShowInstall={() => {}}
        onShowComingSoon={() => {}}
        onShowMenus={() => {}}
        selfProfile={selfProfile}
        services={services}
      />
      <Toast />
    </>,
  );
}

afterEach(() => {
  cleanup();
  dismissToast();
});

test('Save account by email: code input appears and stays after a tick; Verify sends type email_change', async () => {
  const { services, calls } = makeServices();
  renderAccount(guest, services);

  fireEvent.click(screen.getAllByRole('button', { name: 'Save account' })[0]);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'anita@gmail.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }));

  const codeInput = await screen.findByLabelText('6-digit code');
  assert.ok(codeInput);
  assert.ok(screen.getAllByText(/Code sent to a\*\*\*@gmail\.com/).length > 0);
  assert.equal(calls[0]?.[0], 'updateUser');

  // A tick passes (the old bug closed the sheet on a late popstate); the code input is still there.
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(screen.getByLabelText('6-digit code'));

  fireEvent.change(codeInput, { target: { value: '123 456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
  await waitFor(() => assert.equal(currentToast()?.message, 'Account saved'));
  const verify = calls.find((c) => c[0] === 'verifyOtp');
  assert.deepEqual(verify?.[1], { email: 'anita@gmail.com', token: '123456', type: 'email_change' });
});

test('Sign in by code: Verify sends type email', async () => {
  const { services, calls } = makeServices();
  renderAccount(guest, services);

  fireEvent.click(screen.getByRole('button', { name: 'Already have an account? Sign in' }));
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'anita@gmail.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }));
  const codeInput = await screen.findByLabelText('6-digit code');
  fireEvent.change(codeInput, { target: { value: '654321' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
  await waitFor(() => assert.equal(currentToast()?.message, 'Signed in as a***@gmail.com'));
  const verify = calls.find((c) => c[0] === 'verifyOtp');
  assert.deepEqual(verify?.[1], { email: 'anita@gmail.com', token: '654321', type: 'email' });
});

test('Sign out calls signOut({scope:"local"}) then ensureUser and shows the toast', async () => {
  const { services, calls } = makeServices();
  renderAccount(saved, services);

  fireEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0]);
  const signOutDialog = await screen.findByRole('dialog');
  fireEvent.click(within(signOutDialog).getByRole('button', { name: 'Sign out' }));

  await waitFor(() => assert.equal(currentToast()?.message, "Signed out. You're now a guest"));
  const signOutIdx = calls.findIndex((c) => c[0] === 'signOut');
  const ensureIdx = calls.findIndex((c) => c[0] === 'ensureUser');
  assert.deepEqual(calls[signOutIdx]?.[1], { scope: 'local' });
  assert.ok(signOutIdx >= 0 && ensureIdx > signOutIdx, 'ensureUser runs after signOut');
});

test('Clear history calls DELETE /api/history and shows the toast', async () => {
  const { services, calls } = makeServices();
  renderAccount(saved, services);

  fireEvent.click(screen.getAllByRole('button', { name: 'Clear history' })[0]);
  const clearDialog = await screen.findByRole('dialog');
  fireEvent.click(within(clearDialog).getByRole('button', { name: 'Clear history' }));

  await waitFor(() => assert.equal(currentToast()?.message, 'History cleared'));
  assert.ok(calls.some((c) => c[0] === 'api' && c[1] === '/api/history' && c[2] === 'DELETE'));
});

test('Account shows the name after updateUser and the band and sex of the This is me profile', async () => {
  const { services, calls } = makeServices();
  const me: ProfileRow = { id: 'p-me', label: 'Me', data: { ...emptyProfileData('adult_30_44'), sex: 'female' }, is_self: true };
  const view = renderAccount(saved, services, me);
  // Header shows the This is me line even before any name is set.
  assert.ok(screen.getAllByText('30–44 · Female').length > 0);
  assert.ok(screen.getByText('Add your name'));

  fireEvent.click(screen.getByRole('button', { name: /Add your name/ }));
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Dr Ramanth' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => assert.equal(currentToast()?.message, 'Name saved'));
  const upd = calls.find((c) => c[0] === 'updateUser');
  assert.deepEqual(upd?.[1], { data: { display_name: 'Dr Ramanth' } });

  // After Supabase reports the new metadata, the header shows the name.
  const withName = { ...saved, user_metadata: { display_name: 'Dr Ramanth' } } as unknown as User;
  view.rerender(
    <>
      <Account
        user={withName}
        credits={12}
        profilesCount={2}
        onCreditsChanged={() => {}}
        onAccountSwitched={() => {}}
        onGoProfiles={() => {}}
        onVoiceSetup={() => {}}
        onHistoryCleared={() => {}}
        onShowInstall={() => {}}
        onShowComingSoon={() => {}}
        onShowMenus={() => {}}
        selfProfile={me}
        services={services}
      />
      <Toast />
    </>,
  );
  assert.ok(screen.getAllByText('Dr Ramanth').length > 0);
  assert.ok(screen.getAllByText('30–44 · Female').length > 0);
});

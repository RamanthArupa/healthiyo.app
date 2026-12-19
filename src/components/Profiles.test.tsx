import './testDom';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Profiles from './Profiles';
import Toast from './Toast';
import { dismissToast, currentToast } from '../lib/toast';
import { emptyProfileData } from '../../shared/profile';
import type { ProfileRow } from '../lib/profiles';

const me: ProfileRow = { id: 'p-me', label: 'Me', data: emptyProfileData('adult') };
const dad: ProfileRow = { id: 'p-dad', label: 'Dad', data: emptyProfileData('adult') };

/** Mirrors App: onChanged reloads the list; here it just drops the deleted row. */
function Harness({ deleter, deletedIds }: { deleter: (id: string) => Promise<void>; deletedIds: string[] }) {
  const [profiles, setProfiles] = useState<ProfileRow[]>([me, dad]);
  return (
    <>
      <Profiles
        profiles={profiles}
        reactions={[]}
        onAdd={() => {}}
        onEdit={() => {}}
        onChanged={() => setProfiles((rows) => rows.filter((r) => !deletedIds.includes(r.id)))}
        onLogHomemade={() => {}}
        onVoiceSetup={() => {}}
        services={{ deleteProfile: deleter }}
      />
      <Toast />
    </>
  );
}

afterEach(() => {
  cleanup();
  dismissToast();
});

test('Delete profile: deleteProfile is called once with the right id and the list drops it', async () => {
  const calls: string[] = [];
  const deleter = async (id: string) => {
    calls.push(id);
  };
  const deletedIds: string[] = [];
  const trackingDeleter = async (id: string) => {
    await deleter(id);
    deletedIds.push(id);
  };
  render(<Harness deleter={trackingDeleter} deletedIds={deletedIds} />);

  assert.ok(screen.getByText('Me'));
  fireEvent.click(screen.getByRole('button', { name: 'More options for Me' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete profile' }));
  assert.ok(await screen.findByText('Delete Me?'));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

  await waitFor(() => assert.equal(currentToast()?.message, 'Me deleted'));
  assert.deepEqual(calls, ['p-me']);
  await waitFor(() => assert.equal(screen.queryByText('Me'), null));
  assert.ok(screen.getByText('Dad'));
});

test('a new guest with no profiles sees no demo button, only Add a person and Set up by voice', () => {
  render(
    <Profiles
      profiles={[]}
      reactions={[]}
      onAdd={() => {}}
      onEdit={() => {}}
      onChanged={() => {}}
      onLogHomemade={() => {}}
      onVoiceSetup={() => {}}
    />,
  );
  assert.ok(screen.getByText(/Add each person in your family/));
  assert.ok(screen.getByRole('button', { name: 'Add a person' }));
  assert.ok(screen.getByRole('button', { name: 'Set up by voice' }));
  assert.equal(screen.queryByText(/demo/i), null);
});

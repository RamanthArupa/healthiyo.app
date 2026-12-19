import './testDom';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Onboarding, { type OnboardingServices } from './Onboarding';
import type { FollowUpQuestion } from '../../shared/profile';
import { nav } from '../lib/nav';

function makeServices(followUps: FollowUpQuestion[] = []) {
  const calls: [string, ...unknown[]][] = [];
  const services: OnboardingServices = {
    createProfile: (async (label: string) => {
      calls.push(['createProfile', label]);
      return 'p-new';
    }) as OnboardingServices['createProfile'],
    updateProfile: (async (id: string) => {
      calls.push(['updateProfile', id]);
    }) as OnboardingServices['updateProfile'],
    claimSelf: (async (id: string) => {
      calls.push(['claimSelf', id]);
    }) as OnboardingServices['claimSelf'],
    followUps: async () => {
      calls.push(['followUps']);
      return followUps;
    },
  };
  return { services, calls };
}

function renderForm(services: OnboardingServices, onSaved?: OnboardingProps['onSaved']) {
  return render(
    <Onboarding
      initial={null}
      onSaved={onSaved ?? (() => {})}
      onSavedAnother={() => {}}
      onCancel={() => {}}
      services={services}
    />,
  );
}

type OnboardingProps = Parameters<typeof Onboarding>[0];

afterEach(() => cleanup());

test('no notes: 0 -> 1 -> 2 -> 4 and shows Save profile, Step 4 of 4', async () => {
  const { services } = makeServices([]);
  renderForm(services);

  fireEvent.change(screen.getByLabelText('Nickname'), { target: { value: 'Me' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText('Any health conditions?'));

  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText('Allergies and diet'));

  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText(/Check .* profile/));
  assert.ok(screen.getByRole('button', { name: 'Save profile' }));
  assert.equal(screen.getByRole('progressbar').getAttribute('aria-label'), 'Step 4 of 4');
});

test('with follow-ups: 0 -> 1 -> 2 -> 3 -> 4, Step 5 of 5', async () => {
  const followUps: FollowUpQuestion[] = [{ field: 'goal', question: 'Any goal?', options: ['none', 'weight', 'muscle'], multi: false }];
  const { services } = makeServices(followUps);
  renderForm(services);

  fireEvent.change(screen.getByLabelText('Nickname'), { target: { value: 'Dad' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText('Any health conditions?'));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText('Allergies and diet'));

  // Notes text triggers the follow-up fetch.
  fireEvent.change(screen.getByLabelText(/Anything else/), { target: { value: 'loves fruit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText('Any goal?'));

  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText(/Check .* profile/));
  assert.equal(screen.getByRole('progressbar').getAttribute('aria-label'), 'Step 5 of 5');
});

test('Save calls createProfile once then claimSelf when This is me is on, and reports the saved profile', async () => {
  const { services, calls } = makeServices([]);
  const saved: { id?: string; label: string }[] = [];
  renderForm(services, (s) => saved.push(s));

  fireEvent.change(screen.getByLabelText('Nickname'), { target: { value: 'Me' } });
  fireEvent.click(screen.getByRole('switch', { name: 'This is me' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save profile' }));

  await waitFor(() => assert.deepEqual(saved, [{ id: 'p-new', label: 'Me' }]));
  const creates = calls.filter((c) => c[0] === 'createProfile');
  assert.equal(creates.length, 1);
  assert.equal(creates[0]?.[1], 'Me');
  assert.deepEqual(calls.filter((c) => c[0] === 'claimSelf'), [['claimSelf', 'p-new']]);
});

test('after Save the popstate closes without a discard prompt (pendingDiscard is null)', async () => {
  const { services } = makeServices([]);
  const saved: { id?: string; label: string }[] = [];
  const view = renderForm(services, (s) => saved.push(s));

  fireEvent.change(screen.getByLabelText('Nickname'), { target: { value: 'Me' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText('Any health conditions?'));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  assert.ok(await screen.findByText('Allergies and diet'));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save profile' }));
  await waitFor(() => assert.equal(saved.length, 1));

  // The app closes the form on save (unmount -> programmatic close with skipGuard).
  view.unmount();
  window.dispatchEvent(new PopStateEvent('popstate'));
  assert.equal(nav.pendingDiscard(), null);
  assert.equal(nav.hasLayer('onboarding'), false);
});

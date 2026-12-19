import './testDom';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import OnboardingOverlay from './OnboardingOverlay';
import { clearOnboardingDraft } from '../lib/onboardingDraft';

function renderOverlay() {
  return render(
    <OnboardingOverlay
      initial={null}
      selfProfile={null}
      user={null}
      onSavedTap={() => {}}
      onSavedAnother={() => {}}
      onDeleted={() => {}}
      onCancelTap={() => {}}
      onDoneVoice={() => {}}
      onCancelVoice={() => {}}
    />,
  );
}

afterEach(() => {
  cleanup();
  clearOnboardingDraft();
});

test('Tap | Voice switch keeps the answers already given', () => {
  renderOverlay();

  fireEvent.change(screen.getByLabelText('Nickname'), { target: { value: 'Me' } });
  assert.equal((screen.getByLabelText('Nickname') as HTMLInputElement).value, 'Me');

  fireEvent.click(screen.getByRole('tab', { name: 'Voice' }));
  assert.equal(screen.getByRole('tab', { name: 'Voice' }).getAttribute('aria-selected'), 'true');

  fireEvent.click(screen.getByRole('tab', { name: 'Tap' }));
  assert.equal(screen.getByRole('tab', { name: 'Tap' }).getAttribute('aria-selected'), 'true');
  assert.equal((screen.getByLabelText('Nickname') as HTMLInputElement).value, 'Me');
});

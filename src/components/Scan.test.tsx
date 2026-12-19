import './testDom';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, render, screen } from '@testing-library/react';
import Scan from './Scan';
import { emptyProfileData } from '../../shared/profile';
import type { ProfileRow } from '../lib/profiles';

const me: ProfileRow = { id: 'p-me', label: 'Me', data: emptyProfileData('adult_30_44') };

afterEach(() => cleanup());

test('the Scan home has no Try-the-demo card and keeps the Read the label fallback', () => {
  render(
    <Scan
      profiles={[me]}
      reactions={[]}
      selectedId="everyone"
      onSelect={() => {}}
      onFlagReaction={() => {}}
      onCredits={() => {}}
      onBuyCredits={() => {}}
    />,
  );
  assert.equal(screen.queryByText(/Try the demo menu/i), null);
  assert.equal(screen.queryByText(/demo menu/i), null);
  assert.ok(screen.getByRole('button', { name: /Read the label/i }));
});

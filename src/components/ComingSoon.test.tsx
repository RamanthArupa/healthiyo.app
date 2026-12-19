import './testDom';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ComingSoon from './ComingSoon';

afterEach(() => cleanup());

test('Coming soon renders the event-menu card first with the QR and Try button; tapping opens demomenu01', async () => {
  const opened: string[] = [];
  render(<ComingSoon onClose={() => {}} onOpenMenu={(slug) => opened.push(slug)} />);

  // First card above the rule packs.
  const cards = Array.from(document.querySelectorAll('.card'));
  assert.ok(cards[0]?.textContent?.includes('Event and restaurant menus'));
  assert.ok(screen.getByText('Preview'));
  assert.ok(screen.getByText(/Scan the QR code on a restaurant or event menu/));
  await waitFor(() => assert.ok(screen.getByAltText('QR code for the demo menu')));
  assert.ok(screen.getByText('Sample data'));

  const btn = screen.getByText('Try the demo menu');
  assert.equal(btn.getAttribute('href'), `${window.location.origin}/m/demomenu01`);
  fireEvent.click(btn);
  assert.deepEqual(opened, ['demomenu01']);
});

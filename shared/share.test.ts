import test from 'node:test';
import assert from 'node:assert/strict';
import { buildShareText, shareReasonWord, shareUrl, waShareLink, type ShareInput } from './share';

const ORIGIN = 'https://healthiyo.app';

function input(patch: Partial<ShareInput> = {}): ShareInput {
  return {
    productName: 'Sea Salt Crisps',
    brand: 'Brand X',
    barcode: '5012345678900',
    statuses: [
      { label: 'Me', status: 'red' },
      { label: 'Dad', status: 'amber' },
      { label: 'Son', status: 'amber' },
    ],
    reasonCode: 'nutrient_red_cared',
    reasonText: 'Salt is high: 2.2 g per 100 g',
    swap: { name: 'Unsalted Rice Cakes', statuses: ['green', 'green', 'green'] },
    origin: ORIGIN,
    ...patch,
  };
}

test('default text carries no nicknames, conditions or health details', () => {
  const text = buildShareText(input());
  assert.equal(
    text,
    [
      'Sea Salt Crisps · Brand X',
      'Not a fit for our family: 1 red, 2 amber (high salt).',
      'Better swap: Unsalted Rice Cakes, green for everyone.',
      'https://healthiyo.app/p/5012345678900',
      'Check any product for your own family · 20 free scans',
    ].join('\n'),
  );
  for (const word of ['Me', 'Dad', 'Son', 'blood pressure', 'diabetes', 'eczema', 'allergy', 'pregnant', 'milk', 'trigger']) {
    assert.ok(!text.includes(word), `default text must not contain "${word}"`);
  }
});

test('toggles: nicknames on, reason off', () => {
  const withNames = buildShareText(input({ includeNicknames: true }));
  assert.ok(withNames.includes('Red for Me, amber for Dad and Son (high salt).'));

  const noReason = buildShareText(input({ includeReason: false }));
  assert.ok(noReason.includes('Not a fit for our family: 1 red, 2 amber.'));
  assert.ok(!noReason.includes('high salt'));

  const namesNoReason = buildShareText(input({ includeNicknames: true, includeReason: false }));
  assert.ok(namesNoReason.includes('Red for Me, amber for Dad and Son.'));
});

test('all-green wording and swap wording', () => {
  const green = buildShareText(
    input({
      statuses: [
        { label: 'Me', status: 'green' },
        { label: 'Dad', status: 'green' },
      ],
      swap: null,
    }),
  );
  assert.ok(green.includes('Fine for our whole family: all green.'));
  assert.ok(!green.includes('Better swap'));

  const mixedSwap = buildShareText(input({ swap: { name: 'Oat Bites', statuses: ['amber', 'green'] } }));
  assert.ok(mixedSwap.includes('Better swap: Oat Bites, suits everyone.'));
});

test('reason word is only the nutrient, allergen or diet', () => {
  assert.equal(shareReasonWord('nutrient_red_cared', 'Salt is high: 2.2 g per 100 g'), 'high salt');
  assert.equal(shareReasonWord('nutrient_amber', 'Sugars is medium: 7 g per 100 g'), 'medium sugars');
  assert.equal(shareReasonWord('allergen', 'Contains milk (Me)'), 'allergen');
  assert.equal(shareReasonWord('diet_vegan', 'Not vegan: contains milk'), 'diet');
  // Conditions, triggers, pregnancy and additives never produce a reason word.
  assert.equal(shareReasonWord('trigger_confirmed', 'Confirmed trigger: milk'), null);
  assert.equal(shareReasonWord('pregnant_caffeine', 'Caffeine over 150 mg per serving in pregnancy'), null);
  assert.equal(shareReasonWord('child_honey', 'Honey is not for under-1s'), null);
  assert.equal(shareReasonWord('additive_sulphite', 'Contains sulphites'), null);
});

test('share url uses the given origin and wa.me link is URL-encoded', () => {
  assert.equal(shareUrl('https://www.healthiyo.com', '5012345678900'), 'https://www.healthiyo.com/p/5012345678900');
  assert.equal(shareUrl('https://www.healthiyo.com/', '5012345678900'), 'https://www.healthiyo.com/p/5012345678900');
  const text = buildShareText(input());
  assert.equal(waShareLink(text), `https://wa.me/?text=${encodeURIComponent(text)}`);
  assert.ok(waShareLink('a b & c').includes('a%20b%20%26%20c'));
});

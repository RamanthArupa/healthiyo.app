import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProfileData, normalizeProfileData, type ProfileData } from './profile';
import {
  MAX_DISHES,
  canAddDish,
  checkDish,
  decideMenuUnlock,
  isMenuExpired,
  menuUnlockRef,
  publicMenuView,
  type MenuDish,
} from './menuCheck';

function profile(patch: Partial<ProfileData> = {}): ProfileData {
  return { ...emptyProfileData('adult'), ...patch };
}

function dish(patch: Partial<MenuDish> = {}): MenuDish {
  return { name: 'Dish', ingredients: 'rice, vegetables, spices', contains: [], mayContain: [], ...patch };
}

const MILK_ALLERGY = profile({ allergies: ['milk'] });
const sonResult = normalizeProfileData({
  ageBand: '4_6',
  conditions: ['eczema'],
  allergies: ['milk'],
  severeAllergies: ['milk'],
  triggerFoods: [{ food: 'milk', status: 'suspected' }],
});
if (!sonResult.ok) throw new Error('test Son profile should be valid');

// --- Wording ---------------------------------------------------------------

test('declared allergen is red: "Contains <allergen> (<nickname>)"', () => {
  const v = checkDish(dish({ contains: ['milk'] }), MILK_ALLERGY, 'Me', '');
  assert.equal(v.status, 'red');
  assert.equal(v.reason, 'Contains Milk (Me)');
});

test('allergen word in the ingredients is red', () => {
  const v = checkDish(dish({ ingredients: 'wheat flour, water' }), profile({ allergies: ['gluten'] }), 'Dad', '');
  assert.equal(v.status, 'red');
  assert.match(v.reason, /Contains Gluten \(Dad\)/);
});

test('green: "Made without <nickname>\'s allergens and triggers"', () => {
  const v = checkDish(dish(), MILK_ALLERGY, 'Me', '');
  assert.equal(v.status, 'green');
  assert.equal(v.reason, "Made without Me's allergens and triggers");
});

test('may contain gives amber: "Check with the kitchen"', () => {
  const v = checkDish(dish({ mayContain: ['milk'] }), MILK_ALLERGY, 'Me', '');
  assert.equal(v.status, 'amber');
  assert.equal(v.reason, 'Check with the kitchen');
});

test('kitchen note mentioning their allergen gives amber', () => {
  const v = checkDish(dish(), profile({ allergies: ['tree_nuts'] }), 'Me', 'We handle nuts at the dessert station');
  assert.equal(v.status, 'amber');
  assert.equal(v.reason, 'Check with the kitchen');
});

test('no ingredient list means the matcher is unsure: amber', () => {
  const v = checkDish(dish({ ingredients: '' }), MILK_ALLERGY, 'Me', '');
  assert.equal(v.status, 'amber');
  assert.equal(v.reason, 'Check with the kitchen');
});

test('severe allergy never gets green: capped at amber', () => {
  const v = checkDish(dish(), sonResult.data, 'Son', '');
  assert.equal(v.status, 'amber');
  assert.equal(v.reason, 'Made without Milk. Ask about cross-contact.');
  // A severe allergen that is actually declared is still red.
  const red = checkDish(dish({ contains: ['milk'] }), sonResult.data, 'Son', '');
  assert.equal(red.status, 'red');
});

test('the wording never says "safe"', () => {
  const profiles = [MILK_ALLERGY, sonResult.data, profile({ diets: ['vegan'] }), profile({ pregnant: true }), profile({ ageBand: 'under_1' })];
  const dishes = [
    dish(),
    dish({ ingredients: '' }),
    dish({ contains: ['milk'] }),
    dish({ mayContain: ['milk'] }),
    dish({ ingredients: 'beef, water' }),
    dish({ ingredients: 'honey, water' }),
    dish({ ingredients: 'milk, sugar' }),
  ];
  for (const p of profiles) {
    for (const d of dishes) {
      const v = checkDish(d, p, 'Me', 'kitchen uses milk and nuts');
      assert.doesNotMatch(v.reason, /safe/i, `${v.reason} should not say safe`);
    }
  }
});

// --- Public read, limits, unlock -------------------------------------------

test('the public menu view never returns the owner id', () => {
  const view = publicMenuView({
    owner_id: 'secret-owner-uuid', // must be ignored even if present in the row
    slug: 'abc123defg',
    title: 'Birthday lunch',
    event_date: '2026-12-24',
    venue_note: 'Hall',
    kitchen_note: 'One fryer',
    updated_at: '2026-12-19T10:00:00Z',
    dishes: [{ position: 1, name: 'Pilau', ingredients: 'rice', contains: ['milk'], may_contain: null }],
  });
  const serialised = JSON.stringify(view);
  assert.ok(!serialised.includes('owner'));
  assert.equal(view.title, 'Birthday lunch');
  assert.deepEqual(view.dishes, [{ name: 'Pilau', ingredients: 'rice', contains: ['milk'], mayContain: [] }]);
});

test('a menu is gone 14 days after the event date (404 logic)', () => {
  const eventDate = '2026-12-01'; // expires 2026-12-15
  assert.equal(isMenuExpired(eventDate, new Date('2026-12-15T10:00:00Z')), false);
  assert.equal(isMenuExpired(eventDate, new Date('2026-12-16T00:00:00Z')), true);
});

test('the 61st dish is refused', () => {
  assert.equal(canAddDish(0), true);
  assert.equal(canAddDish(MAX_DISHES - 1), true);
  assert.equal(canAddDish(MAX_DISHES), false);
});

test('the unlock gate: paid and already unlocked are ok, insufficient is 402', () => {
  assert.deepEqual(decideMenuUnlock({ status: 'paid', balance: 19 }), { ok: true, httpStatus: 200 });
  assert.deepEqual(decideMenuUnlock({ status: 'already_unlocked', balance: 19 }), { ok: true, httpStatus: 200 });
  assert.deepEqual(decideMenuUnlock({ status: 'insufficient', balance: 0 }), { ok: false, httpStatus: 402 });
});

test('the unlock ref is one per household per menu: idempotent, separate households pay separately', () => {
  // The ref is deterministic per menu, so the ledger's unique (owner_id, ref)
  // makes the charge idempotent; a different owner is a different row.
  assert.equal(menuUnlockRef('menu-1'), 'menu_unlock:menu-1');
  assert.equal(menuUnlockRef('menu-1'), menuUnlockRef('menu-1'));
  assert.notEqual(menuUnlockRef('menu-1'), menuUnlockRef('menu-2'));
});

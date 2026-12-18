import test from 'node:test';
import assert from 'node:assert/strict';
import { caloriesPerServing, caloriesLine, type CaloriesView } from './calories';
import type { FoodProduct } from './foodVerdict';

function food(patch: Partial<FoodProduct> = {}): FoodProduct {
  return {
    name: 'Test',
    isDrink: false,
    nutrients: {},
    ingredients: null,
    allergenPanel: null,
    mayContain: null,
    allergenPanelVerified: true,
    ...patch,
  };
}

const ADULT: CaloriesView = { everyone: false, anyAdult: true, shownIsAdult: true };
const EVERYONE_WITH_ADULT: CaloriesView = { everyone: true, anyAdult: true, shownIsAdult: false };
const CHILD: CaloriesView = { everyone: false, anyAdult: true, shownIsAdult: false };
const EVERYONE_ALL_CHILDREN: CaloriesView = { everyone: true, anyAdult: false, shownIsAdult: false };

test('calories are energy x serving / 100, rounded to the nearest 10', () => {
  const c = caloriesPerServing(food({ nutrients: { energyKcal: 100 }, servingSizeG: 30 }));
  assert.deepEqual(c, { kcal: 30, perServing: true, servingG: 30 });
  // 155 x 33 / 100 = 51.15 -> 50
  const rounded = caloriesPerServing(food({ nutrients: { energyKcal: 155 }, servingSizeG: 33 }));
  assert.equal(rounded?.kcal, 50);
  // 47.5 x 30 / 100 = 14.25 -> 10
  const low = caloriesPerServing(food({ nutrients: { energyKcal: 47.5 }, servingSizeG: 30 }));
  assert.equal(low?.kcal, 10);
  // 90 x 40 / 100 = 36 -> 40 (rounds up)
  const up = caloriesPerServing(food({ nutrients: { energyKcal: 90 }, servingSizeG: 40 }));
  assert.equal(up?.kcal, 40);
});

test('kJ is divided by 4.184 when kcal is missing', () => {
  const c = caloriesPerServing(food({ nutrients: { energyKj: 418.4 }, servingSizeG: 40 }));
  assert.deepEqual(c, { kcal: 40, perServing: true, servingG: 40 });
});

test('no serving size returns the per-100 g value with the flag', () => {
  const c = caloriesPerServing(food({ nutrients: { energyKcal: 253 } }));
  assert.deepEqual(c, { kcal: 250, perServing: false, servingG: null });
  const zero = caloriesPerServing(food({ nutrients: { energyKcal: 253 }, servingSizeG: 0 }));
  assert.equal(zero?.perServing, false);
});

test('no energy at all returns null', () => {
  assert.equal(caloriesPerServing(food({ servingSizeG: 30 })), null);
});

test('the line shows per-serving wording only for adults', () => {
  assert.equal(caloriesLine(food({ nutrients: { energyKcal: 100 }, servingSizeG: 30 }), ADULT), 'About 30 kcal per serving (30 g)');
  assert.equal(caloriesLine(food({ nutrients: { energyKcal: 253 } }), ADULT), 'About 250 kcal per 100 g');
});

test('never on a child card, and in Everyone only when at least one profile is an adult', () => {
  const product = food({ nutrients: { energyKcal: 100 }, servingSizeG: 30 });
  assert.equal(caloriesLine(product, CHILD), null);
  assert.equal(caloriesLine(product, EVERYONE_ALL_CHILDREN), null);
  assert.equal(caloriesLine(product, EVERYONE_WITH_ADULT), 'About 30 kcal per serving (30 g)');
});

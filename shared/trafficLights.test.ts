import test from 'node:test';
import assert from 'node:assert/strict';
import { trafficLights } from './trafficLights';
import type { FoodProduct } from './foodVerdict';

function food(patch: Partial<FoodProduct> = {}): FoodProduct {
  return {
    name: 'Test',
    isDrink: false,
    nutrients: { fat: 31, saturates: 2.4, sugars: 0.6, salt: 1.6 },
    ingredients: 'x',
    allergenPanel: null,
    mayContain: null,
    allergenPanelVerified: false,
    ...patch,
  };
}

test('FSA bands per 100 g for food', () => {
  assert.deepEqual(
    trafficLights(food()).map((l) => [l.nutrient, l.band]),
    [
      ['fat', 'red'],
      ['saturates', 'amber'],
      ['sugars', 'green'],
      ['salt', 'red'],
    ],
  );
});

test('drinks use the drink thresholds and sodium becomes salt', () => {
  const lights = trafficLights(food({ isDrink: true, nutrients: { fat: 2, saturates: 0.5, sugars: 11.25, sodium: 400 } }));
  // sodium 400 mg -> salt 1.0 g (drink red above 0.75)
  assert.deepEqual(
    lights.map((l) => [l.nutrient, l.band]),
    [
      ['fat', 'amber'],
      ['saturates', 'green'],
      ['sugars', 'amber'],
      ['salt', 'red'],
    ],
  );
  assert.equal(lights.find((l) => l.nutrient === 'salt')?.value, 1);
});

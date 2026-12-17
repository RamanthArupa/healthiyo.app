import test from 'node:test';
import assert from 'node:assert/strict';
import type { FoodProduct } from './foodVerdict';
import {
  buildLabelFood,
  compareWithDatabase,
  convertToPer100,
  mergeLabelReads,
  needsEscalation,
  normalizeIngredientList,
  parseLabelRead,
  thresholdFields,
  type LabelRead,
} from './label';

function read(fields: Record<string, { value: unknown; confidence: number }>, folded = false): LabelRead {
  return parseLabelRead({ folded_or_hidden: folded, fields });
}

const baseFields = {
  name: { value: 'Oat drink', confidence: 0.95 },
  brand: { value: 'Demo', confidence: 0.9 },
  basis: { value: 'per_100', confidence: 0.95 },
  energy_kcal: { value: 45, confidence: 0.9 },
  fat: { value: 1.2, confidence: 0.9 },
  saturates: { value: 0.2, confidence: 0.9 },
  sugars: { value: 3.1, confidence: 0.9 },
  salt: { value: 0.1, confidence: 0.9 },
  sodium_mg: { value: null, confidence: 0 },
  protein: { value: 1, confidence: 0.9 },
  serving_size_g: { value: 250, confidence: 0.9 },
  ingredients: { value: 'water, oats, salt', confidence: 0.9 },
  allergen_panel: { value: 'Contains: oats (gluten)', confidence: 0.9 },
  may_contain: { value: 'May contain nuts', confidence: 0.85 },
  is_drink: { value: true, confidence: 0.9 },
  caffeine_per_serving_mg: { value: null, confidence: 0 },
};

test('parseLabelRead coerces fields and clamps confidence', () => {
  const r = read({
    name: { value: '  Beans  ', confidence: 1.5 },
    fat: { value: -3, confidence: 0.9 },
    sugars: { value: 'lots', confidence: 0.9 },
    basis: { value: 'per_bottle', confidence: 0.9 },
    is_drink: { value: 'yes', confidence: 0.9 },
    unknown_field: { value: 'x', confidence: 1 },
  });
  assert.equal(r.fields.name?.value, 'Beans');
  assert.equal(r.fields.name?.confidence, 1);
  assert.equal(r.fields.fat?.value, null);
  assert.equal(r.fields.sugars?.value, null);
  assert.equal(r.fields.basis?.value, 'unknown');
  assert.equal(r.fields.is_drink?.value, null);
  assert.equal((r.fields as Record<string, unknown>).unknown_field, undefined);
});

test('escalation when any field confidence is below 0.7 or the label is folded', () => {
  assert.equal(needsEscalation([read(baseFields)]), false);
  assert.equal(needsEscalation([read({ ...baseFields, salt: { value: 0.1, confidence: 0.69 } })]), true);
  assert.equal(needsEscalation([read(baseFields, true)]), true);
  // null values are not low-confidence reads
  assert.equal(needsEscalation([read({ ...baseFields, may_contain: { value: null, confidence: 0 } })]), false);
});

test('merge keeps the most confident read for each field', () => {
  const initial = read({ ...baseFields, salt: { value: 0.4, confidence: 0.5 }, name: { value: 'Wrong', confidence: 0.6 } });
  const escalated = read({ ...baseFields, salt: { value: 0.2, confidence: 0.9 }, name: { value: 'Right', confidence: 0.8 } });
  const merged = mergeLabelReads([initial, escalated], false);
  assert.equal(merged.fields.salt?.value, 0.2);
  assert.equal(merged.fields.name?.value, 'Right');
  // field only present in one read survives
  const partial = read({ sugars: { value: 9, confidence: 0.95 } });
  const merged2 = mergeLabelReads([initial, partial], false);
  assert.equal(merged2.fields.sugars?.value, 9);
});

test('anything still below 0.7 after the merge is dropped', () => {
  const merged = mergeLabelReads([read({ ...baseFields, salt: { value: 0.5, confidence: 0.6 } })], false);
  const { kept, dropped } = thresholdFields(merged);
  assert.equal(kept.salt, undefined);
  assert.ok(dropped.includes('salt'));
  assert.equal(kept.sugars, 3.1);
  assert.equal(kept.name, 'Oat drink');
});

test('per-serving values convert to per 100; per-serving without serving size is dropped', () => {
  const kept = {
    basis: 'per_serving',
    serving_size_g: 50,
    sugars: 5,
    salt: 0.2,
    caffeine_per_serving_mg: 40,
  };
  const { nutrients, caffeinePerServingMg } = convertToPer100(kept);
  assert.equal(nutrients.sugars, 10);
  assert.equal(nutrients.salt, 0.4);
  assert.equal(caffeinePerServingMg, 40);

  assert.deepEqual(convertToPer100({ basis: 'per_serving', sugars: 5 }).nutrients, {});
  assert.deepEqual(convertToPer100({ basis: 'unknown', sugars: 5 }).nutrients, {});
});

test('allergen panel verified only when ingredients and panel were read and nothing was cropped', () => {
  const ok = buildLabelFood(mergeLabelReads([read(baseFields)], false), 'Pack');
  assert.equal(ok.food.allergenPanelVerified, true);
  assert.equal(ok.food.isDrink, true);
  assert.equal(ok.food.name, 'Oat drink');

  const folded = buildLabelFood(mergeLabelReads([read(baseFields, true)], true), 'Pack');
  assert.equal(folded.food.allergenPanelVerified, false);

  const noPanel = read({ ...baseFields, allergen_panel: { value: null, confidence: 0 } });
  assert.equal(buildLabelFood(mergeLabelReads([noPanel], false), 'Pack').food.allergenPanelVerified, false);

  const lowPanel = read({ ...baseFields, allergen_panel: { value: 'Contains: milk', confidence: 0.5 } });
  const res = buildLabelFood(mergeLabelReads([lowPanel], false), 'Pack');
  assert.equal(res.food.allergenPanel, null);
  assert.equal(res.food.allergenPanelVerified, false);
});

function food(patch: Partial<FoodProduct> = {}): FoodProduct {
  return {
    name: 'DB product',
    isDrink: false,
    nutrients: { fat: 1, saturates: 1, sugars: 5, salt: 1.0 },
    ingredients: 'water, oats, salt',
    allergenPanel: 'Contains: oats',
    mayContain: null,
    allergenPanelVerified: true,
    ...patch,
  };
}

test('database comparison: differs only when gap > 0.1 g AND > 20%', () => {
  // gap 0.15 on 1.0 -> 15%: not more than 20% -> same
  assert.equal(compareWithDatabase(food({ nutrients: { salt: 1.15, sugars: 5, saturates: 1 } }), food()).mismatch, false);
  // gap 0.09 on 0.4 -> 22.5% but not > 0.1 g -> same
  assert.equal(compareWithDatabase(food({ nutrients: { salt: 0.49, sugars: 5, saturates: 1 } }), food({ nutrients: { salt: 0.4, sugars: 5, saturates: 1 } })).mismatch, false);
  // gap 0.3 on 1.0 -> 30% and > 0.1 -> differs
  const diff = compareWithDatabase(food({ nutrients: { salt: 1.3, sugars: 5, saturates: 1 } }), food());
  assert.equal(diff.mismatch, true);
  assert.equal(diff.verdictHeld, false);
  assert.match(diff.differences[0], /Salt differs/);
});

test('database comparison: sugars and saturates are compared too, pack wins', () => {
  const c = compareWithDatabase(food({ nutrients: { salt: 1, sugars: 10, saturates: 2 } }), food());
  assert.equal(c.mismatch, true);
  assert.equal(c.differences.length, 2);
});

test('database comparison: different ingredient lists are a mismatch', () => {
  const c = compareWithDatabase(food({ ingredients: 'water, oats, honey' }), food());
  assert.equal(c.mismatch, true);
  assert.match(c.differences.join(' '), /Ingredients differ/);
  assert.deepEqual(normalizeIngredientList('Water, OATS (12%), salt.'), normalizeIngredientList('water, oats, salt'));
});

test('database comparison: nutrition panel not read holds the verdict with a mismatch', () => {
  const c = compareWithDatabase(food({ nutrients: {} }), food());
  assert.equal(c.mismatch, true);
  assert.equal(c.verdictHeld, true);
});

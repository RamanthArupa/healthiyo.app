import test from 'node:test';
import assert from 'node:assert/strict';
import { ALLERGIES, ALLERGY_LABELS, emptyProfileData, type Allergy } from './profile';
import { evaluateFood, type FoodProduct } from './foodVerdict';

function product(ingredients: string): FoodProduct {
  return {
    name: 'Test',
    isDrink: false,
    nutrients: { fat: 1, saturates: 0.5, sugars: 2, salt: 0.1 },
    ingredients,
    allergenPanel: null,
    mayContain: null,
    allergenPanelVerified: true,
  };
}

function allergic(allergy: Allergy) {
  return { ...emptyProfileData('adult'), allergies: [allergy] };
}

test('the allergen list has the 14 EU/UK/GCC keys', () => {
  assert.equal(ALLERGIES.length, 14);
  assert.equal(ALLERGY_LABELS.shellfish, 'Shellfish (crustaceans)');
  for (const key of ['celery', 'mustard', 'lupin', 'molluscs', 'sulphites']) {
    assert.ok((ALLERGIES as readonly string[]).includes(key), key);
  }
});

test('celery matches as a whole word only, plus celeriac and celery salt', () => {
  const p = allergic('celery');
  for (const ing of ['celery', 'celery salt, water', 'celeriac purée', 'vegetable stock (celery)']) {
    assert.equal(evaluateFood(product(ing), p).status, 'red', ing);
  }
  assert.notEqual(evaluateFood(product('celerylike flavouring, water'), p).status, 'red');
});

test('mustard matches mustard, mustard seed and mustard oil, but not mustard greens', () => {
  const p = allergic('mustard');
  for (const ing of ['mustard', 'mustard seed, salt', 'mustard oil', 'honey mustard dressing']) {
    assert.equal(evaluateFood(product(ing), p).status, 'red', ing);
  }
  assert.notEqual(evaluateFood(product('mustard greens, olive oil'), p).status, 'red');
});

test('lupin matches lupin, lupine and lupin flour', () => {
  const p = allergic('lupin');
  for (const ing of ['lupin', 'lupine flour', 'lupin flour, salt']) {
    assert.equal(evaluateFood(product(ing), p).status, 'red', ing);
  }
  assert.notEqual(evaluateFood(product('wheat flour, water'), p).status, 'red');
});

test('molluscs matches squid, calamari, octopus, mussel, clam, oyster, scallop, snail, escargot and cuttlefish', () => {
  const p = allergic('molluscs');
  for (const ing of ['squid', 'calamari rings', 'octopus', 'mussels', 'clams', 'oysters', 'scallops', 'snail', 'escargot', 'cuttlefish']) {
    assert.equal(evaluateFood(product(ing), p).status, 'red', ing);
  }
  assert.notEqual(evaluateFood(product('prawns, rice'), p).status, 'red');
});

test('sulphites match sulphite words and E220 to E228', () => {
  const p = allergic('sulphites');
  for (const ing of ['sodium metabisulphite', 'sulphur dioxide', 'sulfur dioxide', 'sulphites', 'E220', 'e 223', 'E-228', 'dried apricot (E224)']) {
    assert.equal(evaluateFood(product(ing), p).status, 'red', ing);
  }
  assert.notEqual(evaluateFood(product('E330, water'), p).status, 'red');
});

test('existing shellfish key still flags squid (unchanged outcome)', () => {
  assert.equal(evaluateFood(product('squid, salt'), allergic('shellfish')).status, 'red');
});

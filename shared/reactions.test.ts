import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProfileData } from './profile';
import {
  applyTriggerChoice,
  isIgnoredIngredient,
  parseHomemadeIngredients,
  patternCandidates,
  possibleTriggers,
  routingFor,
  singularize,
  splitLabelIngredients,
  triggerNotes,
  type ReactionRecord,
} from './reactions';

function reaction(patch: Partial<ReactionRecord>): ReactionRecord {
  return {
    id: 'r1',
    profileId: 'p1',
    foodName: 'Dish',
    source: 'homemade',
    ingredients: [],
    kinds: [],
    hoursAfter: null,
    occurredOn: '2026-12-17',
    ...patch,
  };
}

test('homemade ingredients split on commas and "and"', () => {
  assert.deepEqual(parseHomemadeIngredients('tomatoes, basil and mozzarella, olive oil and salt'), [
    'tomatoes',
    'basil',
    'mozzarella',
    'olive oil',
    'salt',
  ]);
  assert.deepEqual(parseHomemadeIngredients(''), []);
});

test('singular form', () => {
  assert.equal(singularize('tomatoes'), 'tomato');
  assert.equal(singularize('berries'), 'berry');
  assert.equal(singularize('eggs'), 'egg');
  assert.equal(singularize('peaches'), 'peach');
  assert.equal(singularize('glass'), 'glass');
  assert.equal(singularize('milk'), 'milk');
});

test('ignored ingredients: water, salt, sugar, oils, yeast, vinegar, spices, flavourings', () => {
  for (const ing of ['water', 'salt', 'sea salt', 'sugar', 'olive oil', 'oils', 'yeast', 'vinegar', 'spices', 'flavourings', 'natural flavouring']) {
    assert.equal(isIgnoredIngredient(ing), true, ing);
  }
  assert.equal(isIgnoredIngredient('tomato'), false);
  assert.equal(isIgnoredIngredient('egg'), false);
});

test('every listed ingredient becomes a possible trigger in singular form, ignored ones dropped', () => {
  const triggers = possibleTriggers([
    reaction({ id: 'r1', ingredients: ['tomatoes', 'basil', 'water', 'eggs'] }),
    reaction({ id: 'r2', ingredients: ['Tomatoes', 'milk'] }),
  ]);
  assert.deepEqual(triggers, ['tomato', 'basil', 'egg', 'milk']);
});

test('later scans show a keep-an-eye note with no colour change', () => {
  const notes = triggerNotes(['tomato', 'egg'], 'Tomato ketchup, sugar, egg yolk');
  assert.equal(notes.length, 2);
  assert.match(notes[0], /Keep an eye on tomato/);
  assert.deepEqual(triggerNotes(['tomato'], 'water, salt'), []);
});

test('an ingredient in two or more flagged foods is a pattern candidate; the app never promotes it alone', () => {
  const reactions = [
    reaction({ id: 'r1', foodName: 'Pasta', ingredients: ['tomato', 'basil'] }),
    reaction({ id: 'r2', foodName: 'Pizza', ingredients: ['tomato', 'milk'] }),
    reaction({ id: 'r3', foodName: 'Toast', ingredients: ['egg'] }),
  ];
  const patterns = patternCandidates(reactions);
  assert.equal(patterns.length, 1);
  assert.equal(patterns[0].ingredient, 'tomato');
  assert.equal(patterns[0].count, 2);
  assert.deepEqual(patterns[0].foodNames, ['Pasta', 'Pizza']);
});

test('the same homemade dish flagged twice shows a pattern note', () => {
  const reactions = [
    reaction({ id: 'r1', foodName: 'Porridge', ingredients: ['oats', 'milk'] }),
    reaction({ id: 'r2', foodName: 'Porridge', ingredients: ['oats', 'milk'] }),
  ];
  const patterns = patternCandidates(reactions);
  assert.deepEqual(patterns.map((p) => p.ingredient).sort(), ['milk', 'oat']);
  assert.deepEqual(patterns[0].foodNames, ['Porridge']);
});

test('routing: swelling or breathing trouble is an emergency', () => {
  const r = routingFor(['swelling_breathing'], 1, 1);
  assert.equal(r.level, 'emergency');
  assert.match(r.message ?? '', /emergency services/i);
});

test('routing: rash or stomach upset within 2 hours suggests a doctor', () => {
  assert.equal(routingFor(['rash_itch'], 2, 1).level, 'see_doctor');
  assert.equal(routingFor(['stomach_upset'], 1.5, 1).level, 'see_doctor');
  assert.equal(routingFor(['rash_itch'], 3, 1).level, 'none');
  assert.equal(routingFor(['eczema_flare'], 1, 1).level, 'none');
});

test('routing: a third reaction for the same person suggests a doctor', () => {
  assert.equal(routingFor(['eczema_flare'], 10, 3).level, 'see_doctor');
  assert.equal(routingFor(['other'], null, 3).level, 'see_doctor');
  assert.equal(routingFor(['other'], null, 2).level, 'none');
});

test('user chooses suspected, confirmed or not now', () => {
  const profile = emptyProfileData('4_6');
  const withEczema = { ...profile, conditions: ['eczema' as const] };
  const suspected = applyTriggerChoice(withEczema, 'tomato', 'suspected');
  assert.deepEqual(suspected.triggerFoods, [{ food: 'tomato', status: 'suspected' }]);
  const confirmed = applyTriggerChoice(suspected, 'tomato', 'confirmed');
  assert.deepEqual(confirmed.triggerFoods, [{ food: 'tomato', status: 'confirmed' }]);
  const notNow = applyTriggerChoice(withEczema, 'tomato', 'not_now');
  assert.deepEqual(notNow.triggerFoods, []);
});

test('label ingredients become tick-box items', () => {
  const items = splitLabelIngredients('Sugar, palm oil, HAZELNUTS (13%), skimmed MILK powder; sugar');
  assert.deepEqual(items, ['Sugar', 'palm oil', 'HAZELNUTS (13%)', 'skimmed MILK powder']);
});

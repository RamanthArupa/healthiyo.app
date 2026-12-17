import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFollowUpAnswers,
  emptyProfileData,
  normalizeProfileData,
  sanitizeFollowUps,
  validateLabel,
  DEMO_PROFILES,
} from './profile';

test('label must be 1 to 40 characters', () => {
  assert.equal(validateLabel('Me'), null);
  assert.equal(validateLabel('  '), 'Nickname must be 1 to 40 characters');
  assert.ok(validateLabel('x'.repeat(41)));
  assert.equal(validateLabel('x'.repeat(40)), null);
});

test('age band is required and unknown values are rejected', () => {
  assert.equal(normalizeProfileData({}).ok, false);
  assert.equal(normalizeProfileData({ ageBand: 'unborn' }).ok, false);
});

test('children get goal none only', () => {
  const res = normalizeProfileData({ ageBand: '4_6', goal: 'weight' });
  assert.ok(res.ok);
  assert.equal(res.data.goal, 'none');
  assert.equal(res.data.pregnant, false);
  assert.equal(applyFollowUpAnswers(res.data, { goal: ['muscle'] }).goal, 'none');
});

test('adults keep weight and muscle goals and pregnancy', () => {
  const res = normalizeProfileData({ ageBand: 'adult', goal: 'weight', pregnant: true });
  assert.ok(res.ok);
  assert.equal(res.data.goal, 'weight');
  assert.equal(res.data.pregnant, true);
});

test('unknown option values are dropped', () => {
  const res = normalizeProfileData({
    ageBand: 'adult',
    conditions: ['high_bp', 'made_up'],
    allergies: ['milk', 'unicorn'],
    diets: ['vegan', 'keto'],
  });
  assert.ok(res.ok);
  assert.deepEqual(res.data.conditions, ['high_bp']);
  assert.deepEqual(res.data.allergies, ['milk']);
  assert.deepEqual(res.data.diets, ['vegan']);
});

test('trigger foods are kept only for eczema profiles', () => {
  const withEczema = normalizeProfileData({
    ageBand: '4_6',
    conditions: ['eczema'],
    triggerFoods: [{ food: 'milk', status: 'suspected' }, { food: 'egg', status: 'confirmed' }, { food: ' milk ', status: 'confirmed' }],
  });
  assert.ok(withEczema.ok);
  assert.deepEqual(withEczema.data.triggerFoods, [
    { food: 'milk', status: 'suspected' },
    { food: 'egg', status: 'confirmed' },
  ]);

  const without = normalizeProfileData({
    ageBand: 'adult',
    conditions: ['asthma'],
    triggerFoods: [{ food: 'milk', status: 'suspected' }],
  });
  assert.ok(without.ok);
  assert.deepEqual(without.data.triggerFoods, []);
});

test('follow-ups keep at most 2 questions with fixed-list options only', () => {
  const qs = sanitizeFollowUps({
    questions: [
      { field: 'allergies', question: 'Any allergies?', options: ['milk', 'egg', 'made_up'] },
      { field: 'not_a_field', question: 'Bad', options: ['x'] },
      { field: 'goal', question: 'Goal?', options: ['weight', 'none'] },
      { field: 'diets', question: 'Third?', options: ['vegan'] },
    ],
  });
  assert.equal(qs.length, 2);
  assert.deepEqual(qs[0], { field: 'allergies', question: 'Any allergies?', options: ['milk', 'egg'], multi: true });
  assert.deepEqual(qs[1], { field: 'goal', question: 'Goal?', options: ['none', 'weight'], multi: false });
  assert.deepEqual(sanitizeFollowUps({ questions: [{ field: 'goal', question: 'x', options: ['nope'] }] }), []);
});

test('applyFollowUpAnswers only accepts fixed-list values', () => {
  const draft = emptyProfileData('adult');
  const next = applyFollowUpAnswers(draft, { allergies: ['milk', 'bogus'], goal: ['muscle'] });
  assert.deepEqual(next.allergies, ['milk']);
  assert.equal(next.goal, 'muscle');
  assert.equal(draft.allergies.length, 0);
});

test('demo profiles are valid and match the brief', () => {
  for (const p of DEMO_PROFILES) {
    assert.equal(validateLabel(p.label), null);
    assert.ok(normalizeProfileData(p.data).ok);
  }
  const [me, dad, son] = DEMO_PROFILES;
  assert.deepEqual(me.data.conditions, ['high_bp']);
  assert.deepEqual(dad.data.conditions, ['diabetes']);
  assert.equal(son.data.ageBand, '4_6');
  assert.deepEqual(son.data.conditions, ['eczema']);
  assert.deepEqual(son.data.triggerFoods, [{ food: 'milk', status: 'suspected' }]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ageBandFromSpeech,
  applyFollowUpAnswers,
  canBePregnant,
  isAdult,
  isChild,
  sexFromSpeech,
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

test('new age bands: children first, adults split, legacy adult accepted; sex defaults to not_said', () => {
  const adult = normalizeProfileData({ ageBand: 'adult_30_44' });
  assert.equal(adult.ok, true);
  if (adult.ok) {
    assert.equal(adult.data.ageBand, 'adult_30_44');
    assert.equal(adult.data.sex, 'not_said');
    assert.equal(isAdult(adult.data.ageBand), true);
    assert.equal(isChild(adult.data.ageBand), false);
  }
  const legacy = normalizeProfileData({ ageBand: 'adult' });
  assert.equal(legacy.ok, true);
  if (legacy.ok) {
    assert.equal(legacy.data.ageBand, 'adult');
    assert.equal(isAdult('adult'), true);
    assert.equal(isChild('adult'), false);
  }
  const teen = normalizeProfileData({ ageBand: '11_17', sex: 'female' });
  assert.equal(teen.ok, true);
  if (teen.ok) {
    assert.equal(teen.data.sex, 'female');
    assert.equal(isChild('11_17'), true);
    assert.equal(isAdult('11_17'), false);
  }
  const bad = normalizeProfileData({ ageBand: 'adult_30_44', sex: 'unknown' });
  assert.equal(bad.ok, true);
  if (bad.ok) assert.equal(bad.data.sex, 'not_said');
});

test('pregnancy is cleared for male, 65+ and children; kept for female/not_said 18–64 and legacy adult', () => {
  assert.equal(canBePregnant('adult_30_44', 'female'), true);
  assert.equal(canBePregnant('adult_18_29', 'not_said'), true);
  assert.equal(canBePregnant('adult', 'not_said'), true);
  assert.equal(canBePregnant('adult_30_44', 'male'), false);
  assert.equal(canBePregnant('adult_65_plus', 'female'), false);
  assert.equal(canBePregnant('11_17', 'female'), false);
  assert.equal(canBePregnant('under_1', 'not_said'), false);

  const cases: [Record<string, unknown>, boolean][] = [
    [{ ageBand: 'adult_30_44', sex: 'female', pregnant: true }, true],
    [{ ageBand: 'adult_30_44', sex: 'not_said', pregnant: true }, true],
    [{ ageBand: 'adult', pregnant: true }, true],
    [{ ageBand: 'adult_30_44', sex: 'male', pregnant: true }, false],
    [{ ageBand: 'adult_65_plus', sex: 'female', pregnant: true }, false],
    [{ ageBand: '11_17', sex: 'female', pregnant: true }, false],
    [{ ageBand: '4_6', sex: 'not_said', pregnant: true }, false],
  ];
  for (const [input, expected] of cases) {
    const r = normalizeProfileData(input);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.data.pregnant, expected, JSON.stringify(input));
  }
});

test('voice mapping: age words to fixed bands and sex words to fixed values', () => {
  assert.equal(ageBandFromSpeech('thirty five'), 'adult_30_44');
  assert.equal(ageBandFromSpeech('She is 35'), 'adult_30_44');
  assert.equal(ageBandFromSpeech('twenty five'), 'adult_18_29');
  assert.equal(ageBandFromSpeech('forty eight'), 'adult_45_64');
  assert.equal(ageBandFromSpeech('seventy two'), 'adult_65_plus');
  assert.equal(ageBandFromSpeech('four'), '4_6');
  assert.equal(ageBandFromSpeech('fifteen'), '11_17');
  assert.equal(ageBandFromSpeech('six months'), 'under_1');
  assert.equal(ageBandFromSpeech('hello there'), null);
  assert.equal(sexFromSpeech("she's a girl"), 'female');
  assert.equal(sexFromSpeech('he is a boy'), 'male');
  assert.equal(sexFromSpeech('rather not say'), 'not_said');
  assert.equal(sexFromSpeech('prefer not to say'), 'not_said');
  assert.equal(sexFromSpeech('banana'), null);
});

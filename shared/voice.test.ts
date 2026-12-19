import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceVoiceSession,
  answerAnyoneElse,
  conditionPrompts,
  isUncertainWording,
  questionsFor,
  redactNicknames,
  startVoiceSession,
  titleCaseNickname,
  triggerStatusFromText,
} from './voice';

test('nickname is trimmed, title-cased and capped at 40 chars in code', () => {
  assert.equal(titleCaseNickname('  son '), 'Son');
  assert.equal(titleCaseNickname('mary jane'), 'Mary Jane');
  assert.equal(titleCaseNickname('a'.repeat(60)).length, 40);
});

test('nickname redaction replaces every occurrence (any case) with "the person"', () => {
  const text = 'Son gets itchy after milk. I think son may also react to egg, and SON avoids nuts.';
  const out = redactNicknames(text, ['Son', 'Dad']);
  assert.equal(out, 'the person gets itchy after milk. I think the person may also react to egg, and the person avoids nuts.');
  assert.ok(!/\bson\b/i.test(out));
});

test('redaction handles longer nicknames first and regex characters', () => {
  assert.equal(redactNicknames('Little Son and Son', ['Son', 'Little Son']), 'the person and the person');
  assert.equal(redactNicknames('A.B. is fine', ['A.B.']), 'the person is fine');
});

test('uncertain wording makes a trigger suspected; confirmed only with doctor or test', () => {
  for (const t of ['I think milk', 'maybe milk', 'it might be milk', 'not sure about milk']) {
    assert.equal(isUncertainWording(t), true, t);
    assert.equal(triggerStatusFromText(t), 'suspected', t);
  }
  assert.equal(triggerStatusFromText('The doctor confirmed milk'), 'confirmed');
  assert.equal(triggerStatusFromText('A test confirmed peanuts'), 'confirmed');
  assert.equal(triggerStatusFromText('Milk seems to set it off'), 'suspected');
  // "maybe the doctor confirmed it" is still unsure wording -> suspected.
  assert.equal(triggerStatusFromText('Maybe the doctor confirmed milk'), 'suspected');
});

test('children skip the goal question and the pregnancy prompt', () => {
  assert.deepEqual(questionsFor('4_6'), ['nickname', 'ageBand', 'sex', 'conditions', 'allergies', 'diets']);
  assert.deepEqual(questionsFor('under_1'), ['nickname', 'ageBand', 'sex', 'conditions', 'allergies', 'diets']);
  assert.deepEqual(questionsFor('adult'), ['nickname', 'ageBand', 'sex', 'conditions', 'allergies', 'diets', 'goal']);

  const childPrompts = conditionPrompts('4_6', []);
  assert.ok(!childPrompts.some((p) => /pregnant/i.test(p)));
  const adultPrompts = conditionPrompts('adult', []);
  assert.ok(adultPrompts.some((p) => /pregnant/i.test(p)));
  const eczemaPrompts = conditionPrompts('4_6', ['eczema']);
  assert.ok(eczemaPrompts.some((p) => /doctor or test confirmed/i.test(p)));
});

test('"anyone else" loop: Yes starts the next person at question 1, No goes to confirm', () => {
  // Person 0 answers 5 questions (child), then "anyone else?".
  let s = startVoiceSession();
  assert.deepEqual(s, { phase: 'questions', personIndex: 0, questionIndex: 0 });
  for (let i = 0; i < 4; i++) s = advanceVoiceSession(s, 5);
  assert.equal(s.questionIndex, 4);
  s = advanceVoiceSession(s, 5);
  assert.deepEqual(s, { phase: 'anyoneElse', personIndex: 0, questionIndex: 0 });

  // Yes -> person 1, question 0.
  const withSecond = answerAnyoneElse(s, true);
  assert.deepEqual(withSecond, { phase: 'questions', personIndex: 1, questionIndex: 0 });

  // Person 1 answers 6 questions (adult) and says No -> confirm.
  let t = withSecond;
  for (let i = 0; i < 5; i++) t = advanceVoiceSession(t, 6);
  t = advanceVoiceSession(t, 6);
  assert.equal(t.phase, 'anyoneElse');
  assert.deepEqual(answerAnyoneElse(t, false), { phase: 'confirm', personIndex: 1, questionIndex: 0 });

  // Non-applicable transitions are no-ops.
  assert.deepEqual(advanceVoiceSession(t, 6), t);
  assert.deepEqual(answerAnyoneElse(withSecond, true), withSecond);
});

// Voice setup (interview) pure rules: fixed questions, nickname redaction,
// suspected/confirmed wording, and the per-person question loop.

import { canBePregnant, isChild, type AgeBand, type Condition, type ProfileData } from './profile';

export const VOICE_QUESTIONS = {
  nickname: 'What should I call this person? Just a nickname.',
  ageBand: 'How old is {name}?',
  sex: 'Is {name} female or male? You can also say prefer not to say.',
  conditions: 'Any health conditions? For example eczema, asthma, diabetes, high blood pressure or a kidney condition.',
  pregnant: 'Is this person pregnant?',
  eczemaTriggers: 'Which foods seem to set it off, and has a doctor or test confirmed any?',
  allergies: 'Any food allergies?',
  diets: 'Vegetarian, vegan, halal, or none?',
  goal: 'Any goal: weight, muscle, or none?',
  anyoneElse: 'Is there anyone else in the family?',
} as const;

export type VoiceQuestionId = 'nickname' | 'ageBand' | 'sex' | 'conditions' | 'allergies' | 'diets' | 'goal';

/** Trim, collapse spaces, title-case, max 40 chars. Handled in code only; never sent to a model. */
export function titleCaseNickname(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!clean) return '';
  return clean
    .split(' ')
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(' ');
}

/** Replaces every occurrence of any nickname heard so far with "the person" before any model call. */
export function redactNicknames(text: string, nicknames: string[]): string {
  let out = text;
  const unique = [...new Set(nicknames.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  for (const nick of unique) {
    const escaped = nick.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'gi'), 'the person');
  }
  return out;
}

const UNCERTAIN_RE = /\b(i think|maybe|might|not sure|perhaps|possibly|probably|i guess|kind of|sort of)\b/i;
const EXPERT_RE = /\b(doctor|gp|paediatrician|pediatrician|allergist|dietitian|test|tests|tested)\b/i;
const CONFIRM_RE = /\b(confirm|confirmed|confirms|diagnosed|diagnosis|positive)\b/i;

/** Words like "I think", "maybe", "might", "not sure" mark an answer as uncertain. */
export function isUncertainWording(text: string): boolean {
  return UNCERTAIN_RE.test(text);
}

/**
 * Trigger-food status from the wording: uncertain wording always makes it
 * suspected; confirmed only when the answer says a doctor or a test confirmed it.
 */
export function triggerStatusFromText(text: string): 'confirmed' | 'suspected' {
  if (isUncertainWording(text)) return 'suspected';
  if (EXPERT_RE.test(text) && CONFIRM_RE.test(text)) return 'confirmed';
  return 'suspected';
}

/** Fills {name} in a spoken prompt with the person's nickname. */
export function fillName(prompt: string, name: string): string {
  return prompt.replace(/{name}/g, name);
}

/** Questions for one person, in order. Children skip the goal question. */
export function questionsFor(ageBand: AgeBand): VoiceQuestionId[] {
  const base: VoiceQuestionId[] = ['nickname', 'ageBand', 'sex', 'conditions', 'allergies', 'diets'];
  return isChild(ageBand) ? base : [...base, 'goal'];
}

/** Spoken prompts for the conditions question: pregnancy for adults, eczema triggers when eczema is picked. */
export function conditionPrompts(ageBand: AgeBand, conditions: Condition[], sex: ProfileData['sex'] = 'not_said'): string[] {
  const prompts: string[] = [VOICE_QUESTIONS.conditions];
  if (canBePregnant(ageBand, sex)) prompts.push(VOICE_QUESTIONS.pregnant);
  if (conditions.includes('eczema')) prompts.push(VOICE_QUESTIONS.eczemaTriggers);
  return prompts;
}

// --- "Is there anyone else in the family?" loop -----------------------------

export type VoiceSessionPhase = 'questions' | 'anyoneElse' | 'confirm';

export interface VoiceSessionState {
  phase: VoiceSessionPhase;
  personIndex: number;
  questionIndex: number;
}

export function startVoiceSession(): VoiceSessionState {
  return { phase: 'questions', personIndex: 0, questionIndex: 0 };
}

/** Moves to the next question for this person, or to "Is there anyone else?" after the last one. */
export function advanceVoiceSession(state: VoiceSessionState, questionCount: number): VoiceSessionState {
  if (state.phase !== 'questions') return state;
  if (state.questionIndex + 1 < questionCount) return { ...state, questionIndex: state.questionIndex + 1 };
  return { phase: 'anyoneElse', personIndex: state.personIndex, questionIndex: 0 };
}

/** Yes loops to question 1 for the next person; No goes to the confirm screen. */
export function answerAnyoneElse(state: VoiceSessionState, yes: boolean): VoiceSessionState {
  if (state.phase !== 'anyoneElse') return state;
  return yes
    ? { phase: 'questions', personIndex: state.personIndex + 1, questionIndex: 0 }
    : { phase: 'confirm', personIndex: state.personIndex, questionIndex: 0 };
}

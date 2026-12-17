// Reaction log, possible triggers, pattern detection and routing (brief section 9).

import type { ProfileData, TriggerStatus } from './profile';

export const REACTION_KINDS = ['eczema_flare', 'rash_itch', 'stomach_upset', 'swelling_breathing', 'other'] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

export const REACTION_KIND_LABELS: Record<ReactionKind, string> = {
  eczema_flare: 'Eczema flare',
  rash_itch: 'Rash or itch',
  stomach_upset: 'Stomach upset',
  swelling_breathing: 'Swelling or breathing trouble',
  other: 'Other',
};

export interface ReactionRecord {
  id: string;
  profileId: string;
  foodName: string;
  source: 'scan' | 'homemade';
  barcode?: string | null;
  ingredients: string[];
  kinds: ReactionKind[];
  hoursAfter: number | null;
  /** YYYY-MM-DD */
  occurredOn: string;
  note?: string | null;
}

const IGNORED_WORDS = new Set([
  'water', 'salt', 'sugar', 'oil', 'yeast', 'vinegar', 'spice', 'flavouring', 'flavoring', 'flavour', 'flavor',
]);

/** Simple English singular form ("tomatoes" → "tomato", "berries" → "berry"). */
export function singularize(word: string): string {
  const w = word.trim().toLowerCase();
  if (w.length <= 3) return w;
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (/(oes|ses|xes|zes|ches|shes)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Water, salt, sugar, oils, yeast, vinegar, spices and flavourings are ignored. */
export function isIgnoredIngredient(ingredient: string): boolean {
  const words = ingredient.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);
  return words.some((w) => IGNORED_WORDS.has(singularize(w)));
}

/** Splits homemade ingredients on commas and "and". */
export function parseHomemadeIngredients(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/,|\band\b/i)) {
    const cleaned = part.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/** Splits a product's label ingredient list into tick-box items. */
export function splitLabelIngredients(ingredientsText: string | null): string[] {
  if (!ingredientsText) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of ingredientsText.split(/[,;]/)) {
    const cleaned = part.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 40) break;
  }
  return out;
}

/** Every listed ingredient of a person's reactions becomes a possible trigger (singular, ignored ones dropped). */
export function possibleTriggers(reactions: Pick<ReactionRecord, 'ingredients'>[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of reactions) {
    for (const raw of r.ingredients) {
      if (isIgnoredIngredient(raw)) continue;
      const singular = singularize(raw);
      if (!singular || seen.has(singular)) continue;
      seen.add(singular);
      out.push(singular);
    }
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** "Keep an eye on it" notes for a later scan; never changes the colour. */
export function triggerNotes(triggers: string[], text: string): string[] {
  const lower = text.toLowerCase();
  const notes: string[] = [];
  for (const trigger of triggers) {
    if (new RegExp(`\\b${escapeRegExp(trigger)}`).test(lower)) {
      notes.push(`Keep an eye on ${trigger} — flagged in a past reaction`);
    }
  }
  return notes;
}

export interface PatternCandidate {
  ingredient: string;
  foodNames: string[];
  count: number;
}

/** Ingredients found in two or more flagged foods for the same person. */
export function patternCandidates(reactions: Pick<ReactionRecord, 'id' | 'foodName' | 'ingredients'>[]): PatternCandidate[] {
  const byIngredient = new Map<string, { reactionIds: Set<string>; foodNames: string[] }>();
  for (const r of reactions) {
    for (const raw of r.ingredients) {
      if (isIgnoredIngredient(raw)) continue;
      const singular = singularize(raw);
      if (!singular) continue;
      let entry = byIngredient.get(singular);
      if (!entry) {
        entry = { reactionIds: new Set(), foodNames: [] };
        byIngredient.set(singular, entry);
      }
      if (!entry.reactionIds.has(r.id)) {
        entry.reactionIds.add(r.id);
        if (!entry.foodNames.includes(r.foodName)) entry.foodNames.push(r.foodName);
      }
    }
  }
  return [...byIngredient.entries()]
    .filter(([, v]) => v.reactionIds.size >= 2)
    .map(([ingredient, v]) => ({ ingredient, foodNames: v.foodNames, count: v.reactionIds.size }))
    .sort((a, b) => b.count - a.count || a.ingredient.localeCompare(b.ingredient));
}

export type RoutingLevel = 'emergency' | 'see_doctor' | 'none';

export interface RoutingResult {
  level: RoutingLevel;
  message: string | null;
}

/**
 * Swelling of the lips, face or throat or trouble breathing → emergency services.
 * A rash or stomach upset within 2 hours, or a third reaction for the same person → see a doctor.
 */
export function routingFor(kinds: ReactionKind[], hoursAfter: number | null, totalReactionsForPerson: number): RoutingResult {
  if (kinds.includes('swelling_breathing')) {
    return {
      level: 'emergency',
      message: 'Swelling of the lips, face or throat or trouble breathing can be a severe allergic reaction. Call your local emergency services now.',
    };
  }
  const fastRashOrStomach = (kinds.includes('rash_itch') || kinds.includes('stomach_upset')) && hoursAfter !== null && hoursAfter <= 2;
  if (fastRashOrStomach || totalReactionsForPerson >= 3) {
    return {
      level: 'see_doctor',
      message: 'This reaction is worth discussing with a doctor or allergist.',
    };
  }
  return { level: 'none', message: null };
}

export type TriggerChoice = TriggerStatus | 'not_now';

/** The user chooses suspected (amber), confirmed (red) or not now. The app never promotes on its own. */
export function applyTriggerChoice(profile: ProfileData, ingredient: string, choice: TriggerChoice): ProfileData {
  if (choice === 'not_now') return profile;
  const food = ingredient.trim();
  if (!food) return profile;
  const existing = profile.triggerFoods.find((t) => t.food.toLowerCase() === food.toLowerCase());
  const triggerFoods = existing
    ? profile.triggerFoods.map((t) => (t.food.toLowerCase() === food.toLowerCase() ? { ...t, status: choice } : t))
    : [...profile.triggerFoods, { food, status: choice }];
  return { ...profile, triggerFoods };
}

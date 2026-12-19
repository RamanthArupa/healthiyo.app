// Profile schema shared by browser and server. Fixed option lists only.

export const AGE_BANDS = ['adult', 'under_1', '1_3', '4_6', '7_10', '11_17'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

export const AGE_BAND_LABELS: Record<AgeBand, string> = {
  adult: 'Adult',
  under_1: 'Under 1',
  '1_3': '1–3 years',
  '4_6': '4–6 years',
  '7_10': '7–10 years',
  '11_17': '11–17 years',
};

export const CONDITIONS = ['high_bp', 'diabetes', 'cholesterol_heart', 'kidney', 'asthma', 'eczema'] as const;
export type Condition = (typeof CONDITIONS)[number];
export const CONDITION_LABELS: Record<Condition, string> = {
  high_bp: 'High blood pressure',
  diabetes: 'Diabetes',
  cholesterol_heart: 'High cholesterol or heart disease',
  kidney: 'Kidney condition',
  asthma: 'Asthma',
  eczema: 'Eczema',
};

export const ALLERGIES = [
  'gluten', 'milk', 'egg', 'peanut', 'tree_nuts', 'soy', 'sesame', 'fish', 'shellfish',
  'celery', 'mustard', 'lupin', 'molluscs', 'sulphites',
] as const;
export type Allergy = (typeof ALLERGIES)[number];
export const ALLERGY_LABELS: Record<Allergy, string> = {
  gluten: 'Gluten',
  milk: 'Milk',
  egg: 'Egg',
  peanut: 'Peanut',
  tree_nuts: 'Tree nuts',
  soy: 'Soy',
  sesame: 'Sesame',
  fish: 'Fish',
  shellfish: 'Shellfish (crustaceans)',
  celery: 'Celery',
  mustard: 'Mustard',
  lupin: 'Lupin',
  molluscs: 'Molluscs',
  sulphites: 'Sulphites',
};

export const DIETS = ['vegan', 'vegetarian', 'halal'] as const;
export type Diet = (typeof DIETS)[number];
export const DIET_LABELS: Record<Diet, string> = {
  vegan: 'Vegan',
  vegetarian: 'Vegetarian',
  halal: 'Halal',
};

export const GOALS = ['none', 'weight', 'muscle'] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABELS: Record<Goal, string> = {
  none: 'No specific goal',
  weight: 'Weight',
  muscle: 'Muscle',
};

export const TRIGGER_STATUSES = ['suspected', 'confirmed'] as const;
export type TriggerStatus = (typeof TRIGGER_STATUSES)[number];

export interface TriggerFood {
  food: string;
  status: TriggerStatus;
}

export interface ProfileData {
  ageBand: AgeBand;
  conditions: Condition[];
  pregnant: boolean;
  allergies: Allergy[];
  /** Allergies flagged severe (reacted badly or carries an adrenaline pen). */
  severeAllergies: Allergy[];
  diets: Diet[];
  goal: Goal;
  triggerFoods: TriggerFood[];
  notes: string;
}

export const MAX_LABEL = 40;
export const MAX_NOTES = 500;
export const MAX_TRIGGER_FOOD = 80;

export function isChild(ageBand: AgeBand): boolean {
  return ageBand !== 'adult';
}

export function validateLabel(label: string): string | null {
  const trimmed = label.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_LABEL) return `Nickname must be 1 to ${MAX_LABEL} characters`;
  return null;
}

function pickList<T extends string>(value: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<T>();
  for (const item of value) {
    if (typeof item === 'string' && (allowed as readonly string[]).includes(item)) {
      seen.add(item as T);
    }
  }
  return allowed.filter((v) => seen.has(v));
}

export function emptyProfileData(ageBand: AgeBand = 'adult'): ProfileData {
  return {
    ageBand,
    conditions: [],
    pregnant: false,
    allergies: [],
    severeAllergies: [],
    diets: [],
    goal: 'none',
    triggerFoods: [],
    notes: '',
  };
}

/**
 * Normalises any profile JSON into a valid ProfileData.
 * Unknown values are dropped; child age bands always get goal "none" and
 * trigger foods are kept only for eczema profiles.
 */
export function normalizeProfileData(input: unknown): { ok: true; data: ProfileData } | { ok: false; errors: string[] } {
  if (!input || typeof input !== 'object') return { ok: false, errors: ['Profile data must be an object'] };
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];

  const ageBand = typeof raw.ageBand === 'string' && (AGE_BANDS as readonly string[]).includes(raw.ageBand)
    ? (raw.ageBand as AgeBand)
    : null;
  if (!ageBand) errors.push('Age band is required');
  if (!ageBand) return { ok: false, errors };

  const child = isChild(ageBand);
  const conditions = pickList(raw.conditions, CONDITIONS);
  const allergies = pickList(raw.allergies, ALLERGIES);
  // Severe flags only make sense on allergies the profile actually has.
  const severeAllergies = pickList(raw.severeAllergies, ALLERGIES).filter((a) => allergies.includes(a));
  const diets = pickList(raw.diets, DIETS);
  const goal = child ? 'none' : pickList([raw.goal], GOALS)[0] ?? 'none';
  const pregnant = !child && raw.pregnant === true;

  const triggerFoods: TriggerFood[] = [];
  if (conditions.includes('eczema') && Array.isArray(raw.triggerFoods)) {
    const seen = new Set<string>();
    for (const item of raw.triggerFoods) {
      if (!item || typeof item !== 'object') continue;
      const t = item as Record<string, unknown>;
      const food = typeof t.food === 'string' ? t.food.trim() : '';
      if (food.length < 1 || food.length > MAX_TRIGGER_FOOD) continue;
      const status: TriggerStatus = t.status === 'confirmed' ? 'confirmed' : 'suspected';
      const key = food.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      triggerFoods.push({ food, status });
    }
  }

  const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, MAX_NOTES) : '';

  return {
    ok: true,
    data: { ageBand, conditions, pregnant, allergies, severeAllergies, diets, goal, triggerFoods, notes },
  };
}

// ---------------------------------------------------------------------------
// Onboarding model follow-ups (fixed option lists only)
// ---------------------------------------------------------------------------

export const FOLLOWUP_FIELDS = {
  ageBand: { values: AGE_BANDS, multi: false },
  conditions: { values: CONDITIONS, multi: true },
  allergies: { values: ALLERGIES, multi: true },
  diets: { values: DIETS, multi: true },
  goal: { values: GOALS, multi: false },
} as const;

export type FollowUpField = keyof typeof FOLLOWUP_FIELDS;

export interface FollowUpQuestion {
  field: FollowUpField;
  question: string;
  options: string[];
  multi: boolean;
}

const MAX_FOLLOWUPS = 2;

/** Keeps at most 2 questions whose field and options are all in the fixed lists. */
export function sanitizeFollowUps(raw: unknown): FollowUpQuestion[] {
  const list =
    raw && typeof raw === 'object' && Array.isArray((raw as { questions?: unknown }).questions)
      ? ((raw as { questions: unknown[] }).questions)
      : [];
  const out: FollowUpQuestion[] = [];
  for (const item of list) {
    if (out.length >= MAX_FOLLOWUPS) break;
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    const field = typeof q.field === 'string' ? q.field : '';
    if (!(field in FOLLOWUP_FIELDS)) continue;
    const spec = FOLLOWUP_FIELDS[field as FollowUpField];
    const question = typeof q.question === 'string' ? q.question.trim().slice(0, 160) : '';
    if (!question) continue;
    const options = pickList(q.options, spec.values as readonly string[]);
    if (options.length < 1) continue;
    out.push({ field: field as FollowUpField, question, options, multi: spec.multi });
  }
  return out;
}

/** Applies a user's chosen answers to a draft profile. */
export function applyFollowUpAnswers(data: ProfileData, answers: Record<string, string[]>): ProfileData {
  const next: ProfileData = { ...data };
  for (const [field, chosen] of Object.entries(answers)) {
    if (!(field in FOLLOWUP_FIELDS)) continue;
    const spec = FOLLOWUP_FIELDS[field as FollowUpField];
    const valid = pickList(chosen, spec.values as readonly string[]);
    if (field === 'ageBand' && valid[0]) {
      next.ageBand = valid[0] as AgeBand;
    } else if (field === 'goal') {
      next.goal = isChild(next.ageBand) ? 'none' : ((valid[0] as Goal) ?? 'none');
    } else if (field === 'conditions') {
      next.conditions = valid as Condition[];
    } else if (field === 'allergies') {
      next.allergies = valid as Allergy[];
    } else if (field === 'diets') {
      next.diets = valid as Diet[];
    }
  }
  const result = normalizeProfileData(next);
  return result.ok ? result.data : data;
}

/** Synthetic demo profiles used for judging and tests. */
export const DEMO_PROFILES: { label: string; data: ProfileData }[] = [
  {
    label: 'Me',
    data: {
      ageBand: 'adult',
      conditions: ['high_bp'],
      pregnant: false,
      allergies: [],
      severeAllergies: [],
      diets: [],
      goal: 'none',
      triggerFoods: [],
      notes: 'Demo profile (synthetic)',
    },
  },
  {
    label: 'Dad',
    data: {
      ageBand: 'adult',
      conditions: ['diabetes'],
      pregnant: false,
      allergies: [],
      severeAllergies: [],
      diets: [],
      goal: 'none',
      triggerFoods: [],
      notes: 'Demo profile (synthetic)',
    },
  },
  {
    label: 'Son',
    data: {
      ageBand: '4_6',
      conditions: ['eczema'],
      pregnant: false,
      allergies: [],
      severeAllergies: [],
      diets: [],
      goal: 'none',
      triggerFoods: [{ food: 'milk', status: 'suspected' }],
      notes: 'Demo profile (synthetic)',
    },
  },
];

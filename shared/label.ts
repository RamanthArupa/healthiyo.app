// Label photo reading: parsing model reads, merging, thresholding, per-serving
// conversion and database comparison (brief section 10). Shared by browser and server.

import type { FoodProduct } from './foodVerdict';

export const CONFIDENCE_THRESHOLD = 0.7;

export const LABEL_FIELD_KEYS = [
  'name',
  'brand',
  'basis',
  'energy_kcal',
  'fat',
  'saturates',
  'sugars',
  'salt',
  'sodium_mg',
  'protein',
  'serving_size_g',
  'ingredients',
  'allergen_panel',
  'may_contain',
  'is_drink',
  'caffeine_per_serving_mg',
] as const;

export type LabelFieldKey = (typeof LABEL_FIELD_KEYS)[number];

export const LABEL_FIELD_LABELS: Record<LabelFieldKey, string> = {
  name: 'Name',
  brand: 'Brand',
  basis: 'Values are',
  energy_kcal: 'Energy (kcal)',
  fat: 'Fat (g)',
  saturates: 'Saturates (g)',
  sugars: 'Sugars (g)',
  salt: 'Salt (g)',
  sodium_mg: 'Sodium (mg)',
  protein: 'Protein (g)',
  serving_size_g: 'Serving size (g)',
  ingredients: 'Ingredients',
  allergen_panel: 'Allergen panel',
  may_contain: 'May contain',
  is_drink: 'Drink',
  caffeine_per_serving_mg: 'Caffeine per serving (mg)',
};

export type LabelBasis = 'per_100' | 'per_serving' | 'unknown';

const STRING_KEYS = new Set<LabelFieldKey>(['name', 'brand', 'ingredients', 'allergen_panel', 'may_contain']);
const NUMBER_KEYS = new Set<LabelFieldKey>([
  'energy_kcal', 'fat', 'saturates', 'sugars', 'salt', 'sodium_mg', 'protein', 'serving_size_g', 'caffeine_per_serving_mg',
]);

export interface LabelField<T = unknown> {
  value: T | null;
  confidence: number;
}

export interface LabelRead {
  foldedOrHidden: boolean;
  fields: Partial<Record<LabelFieldKey, LabelField>>;
}

export interface MergedLabel {
  fields: Partial<Record<LabelFieldKey, LabelField>>;
  foldedOrHidden: boolean;
}

function clampConfidence(c: unknown): number {
  const n = typeof c === 'number' && Number.isFinite(c) ? c : 0;
  return Math.max(0, Math.min(1, n));
}

function coerceField(key: LabelFieldKey, raw: unknown): LabelField {
  if (!raw || typeof raw !== 'object') return { value: null, confidence: 0 };
  const r = raw as Record<string, unknown>;
  const confidence = clampConfidence(r.confidence);
  const value = r.value;

  if (key === 'basis') {
    return value === 'per_100' || value === 'per_serving' ? { value, confidence } : { value: 'unknown', confidence: 0 };
  }
  if (key === 'is_drink') {
    return typeof value === 'boolean' ? { value, confidence } : { value: null, confidence: 0 };
  }
  if (STRING_KEYS.has(key)) {
    if (typeof value !== 'string' || !value.trim()) return { value: null, confidence: 0 };
    return { value: value.trim(), confidence };
  }
  if (NUMBER_KEYS.has(key)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return { value: null, confidence: 0 };
    return { value, confidence };
  }
  return { value: null, confidence: 0 };
}

/** Parses the raw JSON answer from the model into a LabelRead. */
export function parseLabelRead(raw: unknown): LabelRead {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawFields = obj.fields && typeof obj.fields === 'object' ? (obj.fields as Record<string, unknown>) : {};
  const fields: Partial<Record<LabelFieldKey, LabelField>> = {};
  for (const key of LABEL_FIELD_KEYS) {
    if (key in rawFields) fields[key] = coerceField(key, rawFields[key]);
  }
  return { foldedOrHidden: obj.folded_or_hidden === true, fields };
}

/** Most confident read wins for each field. */
export function mergeLabelReads(reads: LabelRead[], foldedOrHidden: boolean): MergedLabel {
  const fields: Partial<Record<LabelFieldKey, LabelField>> = {};
  for (const key of LABEL_FIELD_KEYS) {
    let best: LabelField | null = null;
    for (const read of reads) {
      const f = read.fields[key];
      if (!f || f.value === null) continue;
      if (!best || f.confidence > best.confidence) best = f;
    }
    if (best) fields[key] = best;
  }
  return { fields, foldedOrHidden };
}

/** After the merge, anything still below 0.7 (or empty) is dropped. Never guess. */
export function thresholdFields(merged: MergedLabel, threshold = CONFIDENCE_THRESHOLD): {
  kept: Partial<Record<LabelFieldKey, unknown>>;
  dropped: LabelFieldKey[];
} {
  const kept: Partial<Record<LabelFieldKey, unknown>> = {};
  const dropped: LabelFieldKey[] = [];
  for (const key of LABEL_FIELD_KEYS) {
    const f = merged.fields[key];
    if (f && f.value !== null && f.confidence >= threshold) kept[key] = f.value;
    else if (f && f.value !== null) dropped.push(key);
  }
  return { kept, dropped };
}

export interface LabelNutrients {
  energyKcal?: number;
  fat?: number;
  saturates?: number;
  sugars?: number;
  salt?: number;
  sodium?: number;
  protein?: number;
}

/** Converts per-serving values to per 100 g/ml. Drops nutrients that cannot be converted. */
export function convertToPer100(kept: Partial<Record<LabelFieldKey, unknown>>): {
  nutrients: LabelNutrients;
  caffeinePerServingMg?: number;
} {
  const basis = kept.basis as LabelBasis | undefined;
  const serving = typeof kept.serving_size_g === 'number' ? kept.serving_size_g : undefined;
  const nutrients: LabelNutrients = {};
  const caffeinePerServingMg = typeof kept.caffeine_per_serving_mg === 'number' ? kept.caffeine_per_serving_mg : undefined;

  if (basis !== 'per_100' && basis !== 'per_serving') return { nutrients, caffeinePerServingMg };
  if (basis === 'per_serving' && (!serving || serving <= 0)) return { nutrients, caffeinePerServingMg };

  const factor = basis === 'per_serving' ? 100 / (serving as number) : 1;
  const map: [keyof LabelNutrients, LabelFieldKey][] = [
    ['energyKcal', 'energy_kcal'],
    ['fat', 'fat'],
    ['saturates', 'saturates'],
    ['sugars', 'sugars'],
    ['salt', 'salt'],
    ['sodium', 'sodium_mg'],
    ['protein', 'protein'],
  ];
  for (const [target, key] of map) {
    const v = kept[key];
    if (typeof v === 'number') nutrients[target] = Number((v * factor).toFixed(4));
  }
  return { nutrients, caffeinePerServingMg };
}

export interface LabelResult {
  food: FoodProduct;
  kept: Partial<Record<LabelFieldKey, unknown>>;
  dropped: LabelFieldKey[];
  foldedOrHidden: boolean;
}

/** Builds the pack product from merged and thresholded reads. */
export function buildLabelFood(
  merged: MergedLabel,
  fallbackName: string,
  threshold = CONFIDENCE_THRESHOLD,
): LabelResult {
  const { kept, dropped } = thresholdFields(merged, threshold);
  const { nutrients, caffeinePerServingMg } = convertToPer100(kept);
  const ingredients = typeof kept.ingredients === 'string' ? (kept.ingredients as string) : null;
  const allergenPanel = typeof kept.allergen_panel === 'string' ? (kept.allergen_panel as string) : null;
  const mayContain = typeof kept.may_contain === 'string' ? (kept.may_contain as string) : null;
  const servingSizeG = typeof kept.serving_size_g === 'number' ? (kept.serving_size_g as number) : undefined;

  const food: FoodProduct = {
    name: typeof kept.name === 'string' ? (kept.name as string) : fallbackName,
    isDrink: kept.is_drink === true,
    nutrients,
    servingSizeG,
    caffeinePerServingMg,
    ingredients,
    allergenPanel,
    mayContain,
    // Verified only if ingredients and the panel were both read and nothing was cropped.
    allergenPanelVerified: Boolean(ingredients && allergenPanel && !merged.foldedOrHidden),
  };

  return { food, kept, dropped, foldedOrHidden: merged.foldedOrHidden };
}

/** True when any read has a field below the threshold or flags a folded / hidden label. */
export function needsEscalation(reads: LabelRead[], threshold = CONFIDENCE_THRESHOLD): boolean {
  return reads.some(
    (r) =>
      r.foldedOrHidden ||
      Object.values(r.fields).some((f) => f && f.value !== null && f.confidence < threshold),
  );
}

// ---------------------------------------------------------------------------
// Comparison with the database record (pack wins)
// ---------------------------------------------------------------------------

export interface LabelComparison {
  mismatch: boolean;
  verdictHeld: boolean;
  differences: string[];
}

function dbSalt(db: FoodProduct): number | null {
  if (typeof db.nutrients.salt === 'number') return db.nutrients.salt;
  if (typeof db.nutrients.sodium === 'number') return (db.nutrients.sodium * 2.5) / 1000;
  return null;
}

function differs(labelValue: number | null | undefined, dbValue: number | null): boolean {
  if (typeof labelValue !== 'number' || dbValue === null || dbValue <= 0) return false;
  const gap = Math.abs(labelValue - dbValue);
  return gap > 0.1 && gap > 0.2 * dbValue;
}

export function normalizeIngredientList(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\d+(\.\d+)?\s*%/g, ' ')
    .split(/[,;.]/)
    .map((s) => s.replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .sort();
}

/**
 * Compares the pack (label) with the database record. A nutrient differs when the
 * gap is more than 0.1 g AND more than 20%. The pack wins; if the nutrition panel
 * was not read, the verdict is held.
 */
export function compareWithDatabase(label: FoodProduct, db: FoodProduct): LabelComparison {
  const differences: string[] = [];
  const ln = label.nutrients;
  const panelRead =
    [ln.fat, ln.saturates, ln.sugars, ln.salt, ln.sodium].some((v) => typeof v === 'number');

  if (!panelRead) {
    return { mismatch: true, verdictHeld: true, differences: ['Nutrition panel was not read'] };
  }

  const checks: [string, number | null | undefined, number | null][] = [
    ['Salt', ln.salt, dbSalt(db)],
    ['Sugars', ln.sugars, typeof db.nutrients.sugars === 'number' ? db.nutrients.sugars : null],
    ['Saturates', ln.saturates, typeof db.nutrients.saturates === 'number' ? db.nutrients.saturates : null],
  ];
  for (const [name, labelValue, dbValue] of checks) {
    if (differs(labelValue, dbValue)) {
      differences.push(`${name} differs: pack ${labelValue} g vs database ${dbValue} g`);
    }
  }

  if (label.ingredients && db.ingredients) {
    const a = normalizeIngredientList(label.ingredients).join('|');
    const b = normalizeIngredientList(db.ingredients).join('|');
    if (a !== b) differences.push('Ingredients differ from the database');
  }

  return { mismatch: differences.length > 0, verdictHeld: false, differences };
}

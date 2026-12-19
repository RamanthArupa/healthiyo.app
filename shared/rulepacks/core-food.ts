// Core food rule pack (brief section 6) plus the smaller food packs that
// together reproduce the original single-engine rules exactly.
// Deterministic: no model ever decides safety.

import { ALLERGIES, isChild, type Allergy, type Condition, type ProfileData } from '../profile';
import type { PackFinding, RulePack } from './types';

// ---------------------------------------------------------------------------
// Public schema (re-exported by shared/foodVerdict.ts)
// ---------------------------------------------------------------------------

export type Nutrient = 'fat' | 'saturates' | 'sugars' | 'salt';
export const NUTRIENTS: Nutrient[] = ['fat', 'saturates', 'sugars', 'salt'];

export type VerdictStatus = 'red' | 'amber' | 'green' | 'no_data' | 'cant_verify' | 'mismatch';

export interface FoodNutrients {
  fat?: number | null;
  saturates?: number | null;
  sugars?: number | null;
  /** g per 100 g / 100 ml */
  salt?: number | null;
  /** mg per 100 g / 100 ml */
  sodium?: number | null;
  energyKcal?: number | null;
  /** kJ per 100 g / 100 ml, used for display-only calories when kcal is missing */
  energyKj?: number | null;
  protein?: number | null;
  /** mg per 100 g / 100 ml */
  caffeineMg?: number | null;
}

export interface FoodProduct {
  name: string;
  isDrink: boolean;
  nutrients: FoodNutrients;
  servingSizeG?: number | null;
  /** mg per serving, when the label gives it directly */
  caffeinePerServingMg?: number | null;
  ingredients: string | null;
  /** Declared allergen panel ("Contains: milk, egg") */
  allergenPanel: string | null;
  mayContain: string | null;
  allergenPanelVerified: boolean;
}

export interface NutrientReading {
  nutrient: Nutrient;
  value: number;
  band: 'red' | 'amber' | 'green';
  caredAbout: boolean;
  amberLimit: number;
  redLimit: number;
}

// ---------------------------------------------------------------------------
// Nutrient bands (UK FSA front-of-pack)
// ---------------------------------------------------------------------------

const BASE_THRESHOLDS: Record<'food' | 'drink', Record<Nutrient, { amber: number; red: number }>> = {
  food: {
    fat: { amber: 3.0, red: 17.5 },
    saturates: { amber: 1.5, red: 5.0 },
    sugars: { amber: 5.0, red: 22.5 },
    salt: { amber: 0.3, red: 1.5 },
  },
  drink: {
    fat: { amber: 1.5, red: 8.75 },
    saturates: { amber: 0.75, red: 2.5 },
    sugars: { amber: 2.5, red: 11.25 },
    salt: { amber: 0.3, red: 0.75 },
  },
};
const CONDITION_THRESHOLDS: { condition: Condition; nutrient: Nutrient; amber?: number; red?: number }[] = [
  { condition: 'high_bp', nutrient: 'salt', amber: 0.3, red: 1.0 },
  { condition: 'kidney', nutrient: 'salt', red: 0.8 },
  { condition: 'diabetes', nutrient: 'sugars', amber: 2.5, red: 10 },
  { condition: 'cholesterol_heart', nutrient: 'saturates', amber: 1.0, red: 3.0 },
];

interface Thresholds {
  limits: Record<Nutrient, { amber: number; red: number }>;
  cared: Set<Nutrient>;
}

export function thresholdsFor(profile: ProfileData, isDrink: boolean): Thresholds {
  const base = BASE_THRESHOLDS[isDrink ? 'drink' : 'food'];
  const limits: Record<Nutrient, { amber: number; red: number }> = {
    fat: { ...base.fat },
    saturates: { ...base.saturates },
    sugars: { ...base.sugars },
    salt: { ...base.salt },
  };
  const cared = new Set<Nutrient>();

  for (const rule of CONDITION_THRESHOLDS) {
    if (!profile.conditions.includes(rule.condition)) continue;
    cared.add(rule.nutrient);
    if (rule.amber !== undefined) limits[rule.nutrient].amber = Math.min(limits[rule.nutrient].amber, rule.amber);
    if (rule.red !== undefined) limits[rule.nutrient].red = Math.min(limits[rule.nutrient].red, rule.red);
  }

  if (isChild(profile.ageBand)) {
    cared.add('salt');
    cared.add('sugars');
  }

  return { limits, cared };
}

export function bandFor(value: number, amber: number, red: number): 'red' | 'amber' | 'green' {
  if (value > red) return 'red';
  if (value > amber) return 'amber';
  return 'green';
}

/** Nutrient readings shared by the packs and the engine's verdict output. */
export function nutrientReadings(
  product: FoodProduct,
  profile: ProfileData,
): { readings: NutrientReading[]; saltWorking: string | undefined } {
  const n = product.nutrients;
  let saltWorking: string | undefined;
  let saltValue: number | null = typeof n.salt === 'number' ? n.salt : null;
  if (saltValue === null && typeof n.sodium === 'number') {
    saltValue = (n.sodium * 2.5) / 1000;
    saltWorking = `Sodium ${fmt(n.sodium)} mg × 2.5 ÷ 1000 = ${fmt(saltValue)} g salt`;
  }
  const rawValues: Record<Nutrient, number | null> = {
    fat: typeof n.fat === 'number' ? n.fat : null,
    saturates: typeof n.saturates === 'number' ? n.saturates : null,
    sugars: typeof n.sugars === 'number' ? n.sugars : null,
    salt: saltValue,
  };
  const { limits, cared } = thresholdsFor(profile, product.isDrink);
  const readings: NutrientReading[] = [];
  for (const nutrient of NUTRIENTS) {
    const value = rawValues[nutrient];
    if (value === null) continue;
    readings.push({
      nutrient,
      value,
      band: bandFor(value, limits[nutrient].amber, limits[nutrient].red),
      caredAbout: cared.has(nutrient),
      amberLimit: limits[nutrient].amber,
      redLimit: limits[nutrient].red,
    });
  }
  return { readings, saltWorking };
}

// ---------------------------------------------------------------------------
// Ingredient matching
// ---------------------------------------------------------------------------

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Most terms match at the start of a word (so "wheat" finds "wheat flour").
 * Whole-word terms never match inside a longer word: "butter" in "butternut",
 * "ham" in "hamamelis". "malt" counts as a whole word or "malted" (which also
 * covers "malt extract", "malt vinegar", "barley malt") but never inside
 * "maltodextrin", "maltitol" or "maltose".
 */
const WHOLE_WORD_TERMS = new Set(['butter', 'ham', 'celery']);

function termRegex(term: string): RegExp {
  if (WHOLE_WORD_TERMS.has(term)) return new RegExp(`\\b${escapeRegExp(term)}\\b`);
  if (term === 'malt') return /\bmalt(?:ed)?\b/;
  // Sulphite E-numbers: E220 to E228, with optional space or hyphen ("E 220", "e-220").
  const eNumber = /^e(22[0-8])$/.exec(term);
  if (eNumber) return new RegExp(`\\be\\s*-?\\s*${eNumber[1]}\\b`);
  return new RegExp(`\\b${escapeRegExp(term)}`);
}

/** Splits an ingredient list into items; an item declaring "free from" is skipped whole. */
function itemsWithout(text: string, exemptPhrases: string[]): string[] {
  return text
    .toLowerCase()
    .split(/[,;()]/)
    .filter((item) => !exemptPhrases.some((phrase) => item.includes(phrase)));
}

const GENERIC_FALSE_FRIENDS = [
  'gluten-free',
  'gluten free',
  'dairy-free',
  'dairy free',
  'non-dairy',
  'non dairy',
  'wheat-free',
  'wheat-free',
  'wheat free',
  'milk-free',
  'milk free',
  'egg-free',
  'egg free',
  'nut-free',
  'nut free',
  'soy-free',
  'soy free',
  'soya-free',
  'soya free',
  'peanut-free',
  'peanut free',
  'sesame-free',
  'sesame free',
  'fish-free',
  'fish free',
  'shellfish-free',
  'shellfish free',
  'sugar-free',
  'sugar free',
  'eggplant',
  'egg plant',
];

const MILK_FALSE_FRIENDS = [
  'coconut milk',
  'cocoa butter',
  'peanut butter',
  'nut butter',
  'shea butter',
  'almond butter',
  'cashew butter',
  'apple butter',
  'almond milk',
  'oat milk',
  'soy milk',
  'soya milk',
  'rice milk',
  'cream of tartar',
];

const ALLERGEN_TERMS: Record<Allergy, string[]> = {
  gluten: ['wheat', 'barley', 'rye', 'spelt', 'semolina', 'malt extract', 'oat', 'couscous', 'kamut', 'triticale', 'bulgur', 'seitan', 'durum', 'malt'],
  milk: ['milk', 'cream', 'butter', 'cheese', 'whey', 'casein', 'caseinate', 'lactose', 'yoghurt', 'yogurt', 'ghee', 'buttermilk'],
  egg: ['egg', 'albumen', 'ovalbumin', 'mayonnaise'],
  peanut: ['peanut', 'groundnut', 'arachis', 'monkey nut'],
  tree_nuts: ['almond', 'hazelnut', 'walnut', 'cashew', 'pecan', 'pistachio', 'brazil nut', 'macadamia', 'praline', 'marzipan', 'pine nut', 'tree nut', 'nuts'],
  soy: ['soy', 'soya', 'tofu', 'edamame', 'tempeh', 'miso'],
  sesame: ['sesame', 'tahini', 'benne', 'gomashio'],
  fish: ['fish', 'anchovy', 'sardine', 'tuna', 'salmon', 'cod', 'haddock', 'mackerel', 'trout', 'herring', 'hake', 'pollock', 'tilapia', 'carp', 'worcestershire'],
  shellfish: [
    'shellfish', 'prawn', 'shrimp', 'crab', 'lobster', 'crayfish', 'langoustine', 'mussel', 'oyster', 'clam',
    'scallop', 'squid', 'octopus', 'cuttlefish', 'cockle', 'whelk', 'crustacean', 'mollusc', 'krill',
  ],
  celery: ['celery', 'celeriac'],
  mustard: ['mustard', 'mustard seed', 'mustard oil'],
  lupin: ['lupin', 'lupine', 'lupin flour'],
  molluscs: [
    'mollusc', 'squid', 'calamari', 'octopus', 'mussel', 'clam', 'oyster', 'scallop', 'snail', 'escargot', 'cuttlefish',
  ],
  sulphites: [
    'sulphite', 'sulfite', 'sulphur dioxide', 'sulfur dioxide', 'metabisulphite', 'metabisulfite',
    'e220', 'e221', 'e222', 'e223', 'e224', 'e225', 'e226', 'e227', 'e228',
  ],
};

const ALLERGEN_NAMES: Record<Allergy, string> = {
  gluten: 'gluten',
  milk: 'milk',
  egg: 'egg',
  peanut: 'peanut',
  tree_nuts: 'tree nuts',
  soy: 'soy',
  sesame: 'sesame',
  fish: 'fish',
  shellfish: 'shellfish',
  celery: 'celery',
  mustard: 'mustard',
  lupin: 'lupin',
  molluscs: 'molluscs',
  sulphites: 'sulphites',
};

/** Extra false friends for individual allergens (removed whole-item, like the milk list). */
const ALLERGEN_FALSE_FRIENDS: Partial<Record<Allergy, string[]>> = {
  milk: MILK_FALSE_FRIENDS,
  mustard: ['mustard greens', 'mustard green'],
  shellfish: ['shellfish-free', 'shellfish free'],
};

/** Every allergen key whose terms appear in the given text (used for free-text dish components). */
export function allergensInText(text: string): Allergy[] {
  return ALLERGIES.filter((a) => findAllergenHits(a, text).length > 0);
}

/** Returns the allergen terms found in the given ingredient/panel text. */
function findAllergenHits(allergen: Allergy, text: string): string[] {
  const name = ALLERGEN_NAMES[allergen];
  const exempt = [
    ...GENERIC_FALSE_FRIENDS,
    `${name} free`,
    `${name}-free`,
    `free from ${name}`,
    ...(ALLERGEN_FALSE_FRIENDS[allergen] ?? []),
  ];
  const items = itemsWithout(text, exempt);
  return ALLERGEN_TERMS[allergen].filter((term) => items.some((item) => termRegex(term).test(item)));
}

const MEAT_TERMS = [
  'meat', 'beef', 'pork', 'chicken', 'lamb', 'mutton', 'turkey', 'veal', 'bacon', 'ham', 'sausage',
  'lard', 'gelatine', 'gelatin', 'suet', 'offal', 'duck', 'goat', 'venison',
];
const FISH_TERMS = ALLERGEN_TERMS.fish;
const SHELLFISH_TERMS = ALLERGEN_TERMS.shellfish;
const EGG_TERMS = ALLERGEN_TERMS.egg;
const DAIRY_TERMS = ALLERGEN_TERMS.milk;

const ALCOHOL_TERMS = [
  'alcohol', 'ethanol', 'wine', 'beer', 'lager', 'cider', 'stout', 'rum', 'vodka', 'gin', 'whisky',
  'whiskey', 'brandy', 'liqueur', 'prosecco', 'champagne', 'sake', 'mirin',
];
const ALCOHOL_FALSE_FRIENDS = ['alcohol-free', 'alcohol free', 'non-alcoholic', 'non alcoholic', 'zero alcohol'];

const RAW_MILK_TERMS = [
  'raw milk', 'unpasteurised milk', 'unpasteurized milk', 'raw cheese', 'unpasteurised cheese',
  'unpasteurized cheese', 'unpasteurised', 'unpasteurized',
];
const RAW_FISH_TERMS = ['sushi', 'sashimi', 'raw fish', 'ceviche', 'tartare', 'carpaccio', 'gravadlax', 'gravlax'];

const HALAL_GELATINE_OK = [
  'halal gelatine', 'halal gelatin', 'beef gelatine', 'beef gelatin', 'chicken gelatine', 'chicken gelatin',
  'fish gelatine', 'fish gelatin', 'vegetable gelatine', 'vegetable gelatin', 'vegan gelatine', 'vegan gelatin',
];

function containsAny(text: string, terms: string[], exemptPhrases: string[] = []): string | null {
  const items = itemsWithout(text, exemptPhrases);
  for (const term of terms) {
    if (items.some((item) => termRegex(term).test(item))) return term;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Additives
// ---------------------------------------------------------------------------

const E_NUMBER_NAMES: { term: string; e: number }[] = [
  { term: 'titanium dioxide', e: 171 },
  { term: 'sulphur dioxide', e: 220 },
  { term: 'sodium sulphite', e: 221 },
  { term: 'sodium metabisulphite', e: 223 },
  { term: 'potassium metabisulphite', e: 224 },
  { term: 'calcium sulphite', e: 226 },
  { term: 'sodium bisulphite', e: 222 },
  { term: 'potassium bisulphite', e: 228 },
  { term: 'calcium bisulphite', e: 227 },
  { term: 'sodium nitrite', e: 250 },
  { term: 'potassium nitrite', e: 251 },
  { term: 'sodium benzoate', e: 211 },
  { term: 'butylated hydroxyanisole', e: 320 },
  { term: 'butylated hydroxytoluene', e: 321 },
  { term: 'tartrazine', e: 102 },
  { term: 'quinoline yellow', e: 104 },
  { term: 'sunset yellow', e: 110 },
  { term: 'carmoisine', e: 122 },
  { term: 'ponceau 4r', e: 124 },
  { term: 'allura red', e: 129 },
  { term: 'phosphoric acid', e: 338 },
  { term: 'sodium phosphate', e: 339 },
  { term: 'disodium phosphate', e: 339 },
  { term: 'trisodium phosphate', e: 339 },
  { term: 'potassium phosphate', e: 340 },
  { term: 'diphosphate', e: 450 },
  { term: 'triphosphate', e: 451 },
  { term: 'polyphosphate', e: 452 },
  { term: 'aspartame', e: 951 },
  { term: 'sucralose', e: 955 },
  { term: 'saccharin', e: 954 },
  { term: 'acesulfame', e: 950 },
  { term: 'cyclamate', e: 952 },
  { term: 'neotame', e: 961 },
  { term: 'advantame', e: 969 },
];

const SULPHITES = new Set([220, 221, 222, 223, 224, 225, 226, 227, 228]);
const PHOSPHATES = new Set([338, 339, 340, 341, 342, 343, 450, 451, 452]);
const WATCHLIST = new Set([171, 250, 251, 211, 320, 321, 102, 104, 110, 122, 124, 129]);
const SWEETENER_E = new Set([950, 951, 952, 954, 955, 957, 959, 960, 961, 962, 969]);

export function findAdditives(ingredients: string): Set<number> {
  const text = ingredients.toLowerCase();
  const found = new Set<number>();
  const re = /\be\s*-?\s*(\d{3})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) found.add(Number(m[1]));
  for (const { term, e } of E_NUMBER_NAMES) {
    if (termRegex(term).test(text)) found.add(e);
  }
  return found;
}

// ---------------------------------------------------------------------------
// Step 4 helpers
// ---------------------------------------------------------------------------

const ULTRA_PROCESSED_TERMS = [
  'hydrogenated', 'glucose-fructose syrup', 'glucose fructose syrup', 'high fructose corn syrup',
  'maltodextrin', 'modified starch', 'modified corn starch', 'modified maize starch',
  'artificial sweetener', 'aspartame', 'sucralose', 'sucralose', 'saccharin', 'acesulfame', 'cyclamate', 'neotame',
];

function firstThreeIngredients(ingredients: string): string[] {
  return ingredients
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3);
}

function fmt(n: number): string {
  return String(Number(n.toFixed(3)));
}

function per100Label(isDrink: boolean): string {
  return isDrink ? 'per 100 ml' : 'per 100 g';
}

/** Caffeine mg per serving: direct label value, or per-100 g scaled by the serving size. */
function caffeinePerServing(product: FoodProduct): number | null {
  if (typeof product.caffeinePerServingMg === 'number') return product.caffeinePerServingMg;
  if (typeof product.nutrients.caffeineMg === 'number' && typeof product.servingSizeG === 'number') {
    return (product.nutrients.caffeineMg * product.servingSizeG) / 100;
  }
  return null;
}

/** The "May contain X" warning for the profile's first matching allergen, or null. */
export function mayContainWarning(product: FoodProduct, profile: ProfileData): string | null {
  const mayContain = product.mayContain ?? '';
  if (!mayContain) return null;
  for (const allergen of profile.allergies) {
    if (findAllergenHits(allergen, mayContain).length > 0) {
      return `May contain ${ALLERGEN_NAMES[allergen]}`;
    }
  }
  return null;
}

/** The profile's first allergen found in the panel or the ingredients, or null. */
export function firstAllergenMatch(product: FoodProduct, profile: ProfileData): Allergy | null {
  const panel = product.allergenPanel ?? '';
  const ingredients = product.ingredients ?? '';
  for (const allergen of profile.allergies) {
    const declaredHits = panel ? findAllergenHits(allergen, panel) : [];
    const ingredientHits = ingredients.trim() ? findAllergenHits(allergen, ingredients) : [];
    if (declaredHits.length > 0 || ingredientHits.length > 0) return allergen;
  }
  return null;
}

/** True when the text mentions the allergen (used for kitchen notes). */
export function mentionsAllergen(text: string, allergen: Allergy): boolean {
  if (!text.trim()) return false;
  return findAllergenHits(allergen, text).length > 0;
}

// ---------------------------------------------------------------------------
// The packs
// ---------------------------------------------------------------------------

/** Nutrient bands: red-and-cared is step 2; every red and every amber is a step-4 finding. */
const nutrientBands: RulePack<FoodProduct> = {
  id: 'core-food',
  appliesTo: () => true,
  findings(product, profile) {
    const unit = per100Label(product.isDrink);
    const { readings } = nutrientReadings(product, profile);
    const nutrientReason = (r: NutrientReading, level: 'high' | 'medium') =>
      `${r.nutrient[0].toUpperCase()}${r.nutrient.slice(1)} ${level === 'high' ? 'is high' : 'is medium'}: ${fmt(r.value)} g ${unit}`;
    const out: PackFinding[] = [];
    for (const r of readings) {
      if (r.band === 'red') {
        if (r.caredAbout) {
          // Step 2: a red nutrient the profile cares about.
          out.push({ step: 2, weight: 95, cared: true, status: 'red', code: 'nutrient_red_cared', reason: nutrientReason(r, 'high') });
        }
        // Step 4: a red nutrient counts as amber on its own, cared or not.
        out.push({
          step: 4,
          weight: r.caredAbout ? 95 : 90,
          cared: true,
          status: 'amber',
          code: r.caredAbout ? 'nutrient_red_cared' : 'nutrient_red',
          reason: nutrientReason(r, 'high'),
        });
      } else if (r.band === 'amber') {
        out.push({ step: 4, weight: 70, cared: r.caredAbout, status: 'amber', code: 'nutrient_amber', reason: nutrientReason(r, 'medium') });
      }
    }
    return out;
  },
};

/** Allergies: declared or ingredient allergen words (step 1) and "may contain" lines (step 4). */
const allergens: RulePack<FoodProduct> = {
  id: 'food-allergens',
  appliesTo: (profile) => profile.allergies.length > 0,
  findings(product, profile) {
    const ingredients = product.ingredients ?? '';
    const hasIngredients = ingredients.trim().length > 0;
    const panel = product.allergenPanel ?? '';
    const out: PackFinding[] = [];
    for (const allergen of profile.allergies) {
      const declaredHits = panel ? findAllergenHits(allergen, panel) : [];
      const ingredientHits = hasIngredients ? findAllergenHits(allergen, ingredients) : [];
      if (declaredHits.length > 0 || ingredientHits.length > 0) {
        const where = declaredHits.length > 0 ? 'declared on the allergen panel' : 'in the ingredients';
        const hit = (declaredHits[0] ?? ingredientHits[0]).trim();
        out.push({
          step: 1,
          weight: 100,
          cared: true,
          status: 'red',
          code: 'allergen',
          reason: `${ALLERGEN_NAMES[allergen][0].toUpperCase()}${ALLERGEN_NAMES[allergen].slice(1)} allergy: ${hit} ${where}`,
        });
      }
    }
    const mayContain = product.mayContain ?? '';
    if (mayContain) {
      for (const allergen of profile.allergies) {
        if (findAllergenHits(allergen, mayContain).length > 0) {
          out.push({
            step: 4,
            weight: 85,
            cared: true,
            status: 'amber',
            code: 'may_contain',
            reason: `May contain ${ALLERGEN_NAMES[allergen]} — on the allergy list`,
          });
          break;
        }
      }
    }
    return out;
  },
};

/** Trigger foods: confirmed is red (step 1), suspected is amber (step 4). */
const triggers: RulePack<FoodProduct> = {
  id: 'food-triggers',
  appliesTo: (profile) => profile.triggerFoods.length > 0,
  findings(product, profile) {
    const ingredients = product.ingredients ?? '';
    if (!ingredients.trim()) return [];
    const out: PackFinding[] = [];
    for (const trigger of profile.triggerFoods) {
      const food = trigger.food.trim().toLowerCase();
      if (!food) continue;
      const masks = food === 'milk' ? MILK_FALSE_FRIENDS : [];
      if (!containsAny(ingredients, [food], masks)) continue;
      if (trigger.status === 'confirmed') {
        out.push({ step: 1, weight: 90, cared: true, status: 'red', code: 'trigger_confirmed', reason: `Confirmed trigger food: ${trigger.food} is in the ingredients` });
      } else {
        out.push({ step: 4, weight: 80, cared: true, status: 'amber', code: 'trigger_suspected', reason: `Suspected trigger: ${trigger.food}. Talk to a doctor before cutting it out.` });
      }
    }
    return out;
  },
};

/** Diet clashes: vegan, vegetarian, halal (step 1). */
const diets: RulePack<FoodProduct> = {
  id: 'food-diets',
  appliesTo: (profile) => profile.diets.length > 0,
  findings(product, profile) {
    const ingredients = product.ingredients ?? '';
    if (!ingredients.trim()) return [];
    const out: PackFinding[] = [];
    const veganTerms = [...MEAT_TERMS, ...DAIRY_TERMS, ...EGG_TERMS, ...FISH_TERMS, ...SHELLFISH_TERMS, 'honey', 'beeswax', 'shellac', 'carmine'];
    const veganMasks = [...GENERIC_FALSE_FRIENDS, ...MILK_FALSE_FRIENDS];
    if (profile.diets.includes('vegan')) {
      const hit = containsAny(ingredients, veganTerms, veganMasks);
      if (hit) out.push({ step: 1, weight: 80, cared: true, status: 'red', code: 'diet_vegan', reason: `Not vegan: contains ${hit}` });
    }
    if (profile.diets.includes('vegetarian')) {
      const hit = containsAny(ingredients, [...MEAT_TERMS, ...FISH_TERMS, ...SHELLFISH_TERMS, 'rennet'], GENERIC_FALSE_FRIENDS);
      if (hit) out.push({ step: 1, weight: 80, cared: true, status: 'red', code: 'diet_vegetarian', reason: `Not vegetarian: contains ${hit}` });
    }
    if (profile.diets.includes('halal')) {
      const porkHit = containsAny(ingredients, ['pork', 'lard', 'ham', 'bacon'], GENERIC_FALSE_FRIENDS);
      if (porkHit) {
        out.push({ step: 1, weight: 80, cared: true, status: 'red', code: 'diet_halal', reason: `Not halal: contains ${porkHit}` });
      } else {
        const gelatineHit = containsAny(ingredients, ['gelatine', 'gelatin'], HALAL_GELATINE_OK);
        if (gelatineHit) {
          out.push({ step: 1, weight: 80, cared: true, status: 'red', code: 'diet_halal', reason: 'Not halal: gelatine of unstated source' });
        } else {
          const alcoholHit = containsAny(ingredients, ALCOHOL_TERMS, ALCOHOL_FALSE_FRIENDS);
          if (alcoholHit) out.push({ step: 1, weight: 80, cared: true, status: 'red', code: 'diet_halal', reason: `Not halal: contains alcohol (${alcoholHit})` });
        }
      }
    }
    return out;
  },
};

/** Pregnancy: alcohol, raw milk, raw fish, caffeine over 150 mg per serving (step 1). */
const pregnancy: RulePack<FoodProduct> = {
  id: 'food-pregnancy',
  appliesTo: (profile) => profile.pregnant,
  findings(product, profile) {
    const ingredients = product.ingredients ?? '';
    const hasIngredients = ingredients.trim().length > 0;
    const out: PackFinding[] = [];
    if (hasIngredients) {
      const alcoholHit = containsAny(ingredients, ALCOHOL_TERMS, ALCOHOL_FALSE_FRIENDS);
      if (alcoholHit) out.push({ step: 1, weight: 85, cared: true, status: 'red', code: 'pregnant_alcohol', reason: `Pregnancy: contains alcohol (${alcoholHit})` });
      const rawMilkHit = containsAny(ingredients, RAW_MILK_TERMS);
      if (rawMilkHit) out.push({ step: 1, weight: 85, cared: true, status: 'red', code: 'pregnant_raw_milk', reason: 'Pregnancy: unpasteurised or raw milk' });
      const rawFishHit = containsAny(ingredients, RAW_FISH_TERMS);
      if (rawFishHit) out.push({ step: 1, weight: 85, cared: true, status: 'red', code: 'pregnant_raw_fish', reason: `Pregnancy: raw fish or sushi (${rawFishHit})` });
    }
    const caffeine = caffeinePerServing(product);
    if (caffeine !== null && caffeine > 150) {
      out.push({ step: 1, weight: 85, cared: true, status: 'red', code: 'pregnant_caffeine', reason: `Pregnancy: ${fmt(caffeine)} mg caffeine per serving (limit 150 mg)` });
    }
    return out;
  },
};

/** Children: honey for under-1s and high caffeine (step 1); any caffeine (step 4). */
const children: RulePack<FoodProduct> = {
  id: 'food-children',
  appliesTo: (profile) => isChild(profile.ageBand),
  findings(product, profile) {
    const ingredients = product.ingredients ?? '';
    const hasIngredients = ingredients.trim().length > 0;
    const caffeine = caffeinePerServing(product);
    const out: PackFinding[] = [];
    if (profile.ageBand === 'under_1' && hasIngredients && containsAny(ingredients, ['honey'])) {
      out.push({ step: 1, weight: 85, cared: true, status: 'red', code: 'child_honey', reason: 'Not for under-1s: contains honey' });
    }
    if (hasIngredients && containsAny(ingredients, ['guarana'])) {
      out.push({ step: 1, weight: 85, cared: true, status: 'red', code: 'child_caffeine', reason: 'High caffeine: contains guarana' });
    } else if (caffeine !== null && caffeine >= 80) {
      out.push({ step: 1, weight: 85, cared: true, status: 'red', code: 'child_caffeine', reason: `High caffeine: ${fmt(caffeine)} mg per serving` });
    }
    const caffeineHit = hasIngredients ? containsAny(ingredients, ['caffeine']) : null;
    if (caffeineHit || (caffeine !== null && caffeine > 0) || (typeof product.nutrients.caffeineMg === 'number' && product.nutrients.caffeineMg > 0)) {
      out.push({ step: 4, weight: 65, cared: true, status: 'amber', code: 'child_caffeine', reason: 'Contains caffeine' });
    }
    return out;
  },
};

/** Conditions: sulphites with asthma and phosphates with kidney (step 3); diabetes sugar in the first three ingredients (step 4). */
const conditions: RulePack<FoodProduct> = {
  id: 'food-conditions',
  appliesTo: (profile) =>
    profile.conditions.includes('asthma') || profile.conditions.includes('kidney') || profile.conditions.includes('diabetes'),
  findings(product, profile) {
    const ingredients = product.ingredients ?? '';
    const hasIngredients = ingredients.trim().length > 0;
    const additives = hasIngredients ? findAdditives(ingredients) : new Set<number>();
    const out: PackFinding[] = [];
    if (profile.conditions.includes('asthma')) {
      for (const e of additives) {
        if (SULPHITES.has(e)) {
          out.push({ step: 3, weight: 88, cared: true, status: 'red', code: 'additive_sulphite', reason: `Asthma: contains sulphites (E${e})` });
          break;
        }
      }
    }
    if (profile.conditions.includes('kidney')) {
      for (const e of additives) {
        if (PHOSPHATES.has(e)) {
          out.push({ step: 3, weight: 88, cared: true, status: 'red', code: 'additive_phosphate', reason: `Kidney condition: contains phosphates (E${e})` });
          break;
        }
      }
    }
    if (profile.conditions.includes('diabetes') && hasIngredients) {
      const first3 = firstThreeIngredients(ingredients);
      const sugarTerms = ['sugar', 'syrup', 'glucose', 'fructose', 'dextrose', 'honey'];
      const hitItem = first3.find((item) => containsAny(item, sugarTerms));
      if (hitItem) {
        out.push({ step: 4, weight: 75, cared: true, status: 'amber', code: 'diabetes_sugar_first3', reason: `Sugar is one of the first three ingredients (${hitItem})` });
      }
    }
    return out;
  },
};

/** Additives for everyone: watchlist amber (step 3) and sweetener E-numbers (step 4). */
const additives: RulePack<FoodProduct> = {
  id: 'food-additives',
  appliesTo: () => true,
  findings(product) {
    const ingredients = product.ingredients ?? '';
    if (!ingredients.trim()) return [];
    const found = [...findAdditives(ingredients)].sort((a, b) => a - b);
    const out: PackFinding[] = [];
    const watchlist = found.filter((e) => WATCHLIST.has(e));
    if (watchlist.length > 0) {
      out.push({ step: 3, weight: 60, cared: true, status: 'amber', code: 'additive_watchlist', reason: `Watchlist additive: contains E${watchlist[0]}` });
    }
    for (const e of found) {
      if (SWEETENER_E.has(e)) {
        out.push({ step: 4, weight: 40, cared: false, status: 'amber', code: 'ultra_processed', reason: `Ultra-processed: contains sweetener E${e}` });
      }
    }
    return out;
  },
};

/** Ultra-processed markers in the ingredient list (step 4, never cared about). */
const ultraProcessed: RulePack<FoodProduct> = {
  id: 'food-ultra-processed',
  appliesTo: () => true,
  findings(product) {
    const ingredients = product.ingredients ?? '';
    if (!ingredients.trim()) return [];
    const items = itemsWithout(ingredients, []);
    const out: PackFinding[] = [];
    for (const term of ULTRA_PROCESSED_TERMS) {
      if (items.some((item) => termRegex(term).test(item))) {
        out.push({ step: 4, weight: 40, cared: false, status: 'amber', code: 'ultra_processed', reason: `Ultra-processed: contains ${term}` });
      }
    }
    return out;
  },
};

/** Goals: weight over 400 kcal, muscle under 10 g protein per 100 (step 4). */
const goals: RulePack<FoodProduct> = {
  id: 'food-goals',
  appliesTo: (profile) => profile.goal !== 'none',
  findings(product, profile) {
    const n = product.nutrients;
    const unit = per100Label(product.isDrink);
    if (profile.goal === 'weight' && typeof n.energyKcal === 'number' && n.energyKcal > 400) {
      return [{ step: 4, weight: 65, cared: true, status: 'amber', code: 'goal_weight', reason: `High energy: ${fmt(n.energyKcal)} kcal ${unit}` }];
    }
    if (profile.goal === 'muscle' && typeof n.protein === 'number' && n.protein < 10) {
      return [{ step: 4, weight: 65, cared: true, status: 'amber', code: 'goal_muscle', reason: `Low protein: ${fmt(n.protein)} g protein ${unit}` }];
    }
    return [];
  },
};

/**
 * Food rule packs in collection order. Pack order preserves the original
 * engine's tie-breaking within a step (first finding wins a weight tie).
 */
export const FOOD_PACKS: RulePack<FoodProduct>[] = [
  nutrientBands,
  allergens,
  triggers,
  diets,
  pregnancy,
  children,
  conditions,
  additives,
  ultraProcessed,
  goals,
];

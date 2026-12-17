// Deterministic food verdict engine (brief section 6).
// No model ever decides safety: every rule here is plain code.

import type { Allergy, Condition, ProfileData } from './profile';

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

export interface FoodVerdict {
  status: VerdictStatus;
  reason: string;
  code: string;
  nutrients: NutrientReading[];
  saltWorking?: string;
  allergenWarning: string | null;
  swapsBlocked: boolean;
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

  if (profile.ageBand !== 'adult') {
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

// ---------------------------------------------------------------------------
// Ingredient matching
// ---------------------------------------------------------------------------

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function termRegex(term: string): RegExp {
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
};

/** Returns the allergen terms found in the given ingredient/panel text. */
function findAllergenHits(allergen: Allergy, text: string): string[] {
  const name = ALLERGEN_NAMES[allergen];
  const exempt = [
    ...GENERIC_FALSE_FRIENDS,
    `${name} free`,
    `${name}-free`,
    `free from ${name}`,
    ...(allergen === 'milk' ? MILK_FALSE_FRIENDS : []),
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

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function fmt(n: number): string {
  return String(Number(n.toFixed(3)));
}

function per100Label(isDrink: boolean): string {
  return isDrink ? 'per 100 ml' : 'per 100 g';
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

interface Finding {
  weight: number;
  code: string;
  reason: string;
}

function highest(findings: Finding[]): Finding {
  return findings.reduce((best, f) => (f.weight > best.weight ? f : best), findings[0]);
}

export function evaluateFood(product: FoodProduct, profile: ProfileData): FoodVerdict {
  const isDrink = product.isDrink;
  const unit = per100Label(isDrink);
  const ingredients = product.ingredients ?? '';
  const hasIngredients = ingredients.trim().length > 0;
  const panel = product.allergenPanel ?? '';
  const mayContain = product.mayContain ?? '';
  const { limits, cared } = thresholdsFor(profile, isDrink);

  // --- Nutrient readings ---------------------------------------------------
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
  const hasNutrients = NUTRIENTS.some((k) => rawValues[k] !== null);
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
  const readingOf = (nutrient: Nutrient) => readings.find((r) => r.nutrient === nutrient);
  const nutrientReason = (r: NutrientReading, level: 'high' | 'medium') =>
    `${r.nutrient[0].toUpperCase()}${r.nutrient.slice(1)} ${level === 'high' ? 'is high' : 'is medium'}: ${fmt(r.value)} g ${unit}`;

  const redNutrientFindings: Finding[] = [];
  const amberNutrientFindings: Finding[] = [];
  for (const r of readings) {
    if (r.band === 'red') {
      redNutrientFindings.push({
        weight: r.caredAbout ? 95 : 90,
        code: r.caredAbout ? 'nutrient_red_cared' : 'nutrient_red',
        reason: nutrientReason(r, 'high'),
      });
    } else if (r.band === 'amber') {
      amberNutrientFindings.push({
        weight: 70,
        code: 'nutrient_amber',
        reason: nutrientReason(r, 'medium'),
      });
    }
  }

  // --- Step 1: red ---------------------------------------------------------
  const step1: Finding[] = [];

  for (const allergen of profile.allergies) {
    const declaredHits = panel ? findAllergenHits(allergen, panel) : [];
    const ingredientHits = hasIngredients ? findAllergenHits(allergen, ingredients) : [];
    if (declaredHits.length > 0 || ingredientHits.length > 0) {
      const where = declaredHits.length > 0 ? 'declared on the allergen panel' : 'in the ingredients';
      const hit = (declaredHits[0] ?? ingredientHits[0]).trim();
      step1.push({
        weight: 100,
        code: 'allergen',
        reason: `${ALLERGEN_NAMES[allergen][0].toUpperCase()}${ALLERGEN_NAMES[allergen].slice(1)} allergy: ${hit} ${where}`,
      });
    }
  }

  if (hasIngredients) {
    for (const trigger of profile.triggerFoods) {
      const food = trigger.food.trim().toLowerCase();
      if (!food) continue;
      const masks = food === 'milk' ? MILK_FALSE_FRIENDS : [];
      if (containsAny(ingredients, [food], masks)) {
        if (trigger.status === 'confirmed') {
          step1.push({
            weight: 90,
            code: 'trigger_confirmed',
            reason: `Confirmed trigger food: ${trigger.food} is in the ingredients`,
          });
        }
      }
    }
  }

  if (hasIngredients) {
    const veganTerms = [...MEAT_TERMS, ...DAIRY_TERMS, ...EGG_TERMS, ...FISH_TERMS, ...SHELLFISH_TERMS, 'honey', 'beeswax', 'shellac', 'carmine'];
    const veganMasks = [...GENERIC_FALSE_FRIENDS, ...MILK_FALSE_FRIENDS];
    if (profile.diets.includes('vegan')) {
      const hit = containsAny(ingredients, veganTerms, veganMasks);
      if (hit) step1.push({ weight: 80, code: 'diet_vegan', reason: `Not vegan: contains ${hit}` });
    }
    if (profile.diets.includes('vegetarian')) {
      const hit = containsAny(ingredients, [...MEAT_TERMS, ...FISH_TERMS, ...SHELLFISH_TERMS, 'rennet'], GENERIC_FALSE_FRIENDS);
      if (hit) step1.push({ weight: 80, code: 'diet_vegetarian', reason: `Not vegetarian: contains ${hit}` });
    }
    if (profile.diets.includes('halal')) {
      const porkHit = containsAny(ingredients, ['pork', 'lard', 'ham', 'bacon'], GENERIC_FALSE_FRIENDS);
      if (porkHit) {
        step1.push({ weight: 80, code: 'diet_halal', reason: `Not halal: contains ${porkHit}` });
      } else {
        const gelatineHit = containsAny(ingredients, ['gelatine', 'gelatin'], HALAL_GELATINE_OK);
        if (gelatineHit) {
          step1.push({ weight: 80, code: 'diet_halal', reason: 'Not halal: gelatine of unstated source' });
        } else {
          const alcoholHit = containsAny(ingredients, ALCOHOL_TERMS, ALCOHOL_FALSE_FRIENDS);
          if (alcoholHit) step1.push({ weight: 80, code: 'diet_halal', reason: `Not halal: contains alcohol (${alcoholHit})` });
        }
      }
    }
  }

  const caffeinePerServing =
    typeof product.caffeinePerServingMg === 'number'
      ? product.caffeinePerServingMg
      : typeof n.caffeineMg === 'number' && typeof product.servingSizeG === 'number'
        ? (n.caffeineMg * product.servingSizeG) / 100
        : null;

  if (profile.pregnant) {
    if (hasIngredients) {
      const alcoholHit = containsAny(ingredients, ALCOHOL_TERMS, ALCOHOL_FALSE_FRIENDS);
      if (alcoholHit) step1.push({ weight: 85, code: 'pregnant_alcohol', reason: `Pregnancy: contains alcohol (${alcoholHit})` });
      const rawMilkHit = containsAny(ingredients, RAW_MILK_TERMS);
      if (rawMilkHit) step1.push({ weight: 85, code: 'pregnant_raw_milk', reason: 'Pregnancy: unpasteurised or raw milk' });
      const rawFishHit = containsAny(ingredients, RAW_FISH_TERMS);
      if (rawFishHit) step1.push({ weight: 85, code: 'pregnant_raw_fish', reason: `Pregnancy: raw fish or sushi (${rawFishHit})` });
    }
    if (caffeinePerServing !== null && caffeinePerServing > 150) {
      step1.push({
        weight: 85,
        code: 'pregnant_caffeine',
        reason: `Pregnancy: ${fmt(caffeinePerServing)} mg caffeine per serving (limit 150 mg)`,
      });
    }
  }

  if (profile.ageBand !== 'adult') {
    if (profile.ageBand === 'under_1' && hasIngredients && containsAny(ingredients, ['honey'])) {
      step1.push({ weight: 85, code: 'child_honey', reason: 'Not for under-1s: contains honey' });
    }
    if (hasIngredients && containsAny(ingredients, ['guarana'])) {
      step1.push({ weight: 85, code: 'child_caffeine', reason: 'High caffeine: contains guarana' });
    } else if (caffeinePerServing !== null && caffeinePerServing >= 80) {
      step1.push({
        weight: 85,
        code: 'child_caffeine',
        reason: `High caffeine: ${fmt(caffeinePerServing)} mg per serving`,
      });
    }
  }

  if (step1.length > 0) {
    const win = highest(step1);
    return {
      status: 'red',
      reason: win.reason,
      code: win.code,
      nutrients: readings,
      saltWorking,
      allergenWarning: null,
      swapsBlocked: false,
    };
  }

  // --- Step 2: red nutrient the profile cares about ------------------------
  const caredRed = redNutrientFindings.filter((f) => f.code === 'nutrient_red_cared');
  if (caredRed.length > 0) {
    const win = highest(caredRed);
    return {
      status: 'red',
      reason: win.reason,
      code: win.code,
      nutrients: readings,
      saltWorking,
      allergenWarning: null,
      swapsBlocked: false,
    };
  }

  // --- Step 3: additives ---------------------------------------------------
  const additives = hasIngredients ? findAdditives(ingredients) : new Set<number>();
  const step3Red: Finding[] = [];
  if (profile.conditions.includes('asthma')) {
    for (const e of additives) {
      if (SULPHITES.has(e)) {
        step3Red.push({ weight: 88, code: 'additive_sulphite', reason: `Asthma: contains sulphites (E${e})` });
        break;
      }
    }
  }
  if (profile.conditions.includes('kidney')) {
    for (const e of additives) {
      if (PHOSPHATES.has(e)) {
        step3Red.push({ weight: 88, code: 'additive_phosphate', reason: `Kidney condition: contains phosphates (E${e})` });
        break;
      }
    }
  }
  if (step3Red.length > 0) {
    const win = highest(step3Red);
    return {
      status: 'red',
      reason: win.reason,
      code: win.code,
      nutrients: readings,
      saltWorking,
      allergenWarning: null,
      swapsBlocked: false,
    };
  }

  // --- Safety guard: no nutrient values and nothing red --------------------
  if (!hasNutrients) {
    return {
      status: 'no_data',
      reason: 'Photograph the panel for a verdict',
      code: 'no_data',
      nutrients: readings,
      saltWorking,
      allergenWarning: null,
      swapsBlocked: false,
    };
  }

  const watchlistHits = [...additives].filter((e) => WATCHLIST.has(e)).sort((a, b) => a - b);
  if (watchlistHits.length > 0) {
    return {
      status: 'amber',
      reason: `Watchlist additive: contains E${watchlistHits[0]}`,
      code: 'additive_watchlist',
      nutrients: readings,
      saltWorking,
      allergenWarning: null,
      swapsBlocked: false,
    };
  }

  // --- Step 4: amber findings ----------------------------------------------
  const step4: (Finding & { cared: boolean })[] = [];

  // A red nutrient the profile does not care about counts as amber on its own.
  for (const f of redNutrientFindings) {
    step4.push({ ...f, cared: true });
  }
  for (const r of readings) {
    if (r.band === 'amber') {
      step4.push({
        weight: 70,
        code: 'nutrient_amber',
        reason: nutrientReason(r, 'medium'),
        cared: r.caredAbout,
      });
    }
  }

  let allergenWarning: string | null = null;
  if (mayContain) {
    for (const allergen of profile.allergies) {
      const hits = findAllergenHits(allergen, mayContain);
      if (hits.length > 0) {
        const name = ALLERGEN_NAMES[allergen];
        allergenWarning = `May contain ${name}`;
        step4.push({
          weight: 85,
          code: 'may_contain',
          reason: `May contain ${name} — on the allergy list`,
          cared: true,
        });
        break;
      }
    }
  }

  if (hasIngredients) {
    for (const trigger of profile.triggerFoods) {
      if (trigger.status !== 'suspected') continue;
      const food = trigger.food.trim().toLowerCase();
      if (!food) continue;
      const masks = food === 'milk' ? MILK_FALSE_FRIENDS : [];
      if (containsAny(ingredients, [food], masks)) {
        step4.push({
          weight: 80,
          code: 'trigger_suspected',
          reason: `Suspected trigger: ${trigger.food}. Talk to a doctor before cutting it out.`,
          cared: true,
        });
      }
    }
  }

  if (profile.conditions.includes('diabetes') && hasIngredients) {
    const first3 = firstThreeIngredients(ingredients);
    const sugarTerms = ['sugar', 'syrup', 'glucose', 'fructose', 'dextrose', 'honey'];
    const hitItem = first3.find((item) => containsAny(item, sugarTerms));
    if (hitItem) {
      step4.push({
        weight: 75,
        code: 'diabetes_sugar_first3',
        reason: `Sugar is one of the first three ingredients (${hitItem})`,
        cared: true,
      });
    }
  }

  if (profile.goal === 'weight' && typeof n.energyKcal === 'number' && n.energyKcal > 400) {
    step4.push({
      weight: 65,
      code: 'goal_weight',
      reason: `High energy: ${fmt(n.energyKcal)} kcal ${unit}`,
      cared: true,
    });
  }

  if (profile.goal === 'muscle' && typeof n.protein === 'number' && n.protein < 10) {
    step4.push({
      weight: 65,
      code: 'goal_muscle',
      reason: `Low protein: ${fmt(n.protein)} g protein ${unit}`,
      cared: true,
    });
  }

  if (profile.ageBand !== 'adult') {
    const caffeineHit = hasIngredients ? containsAny(ingredients, ['caffeine']) : null;
    if (caffeineHit || (caffeinePerServing !== null && caffeinePerServing > 0) || (typeof n.caffeineMg === 'number' && n.caffeineMg > 0)) {
      step4.push({ weight: 65, code: 'child_caffeine', reason: 'Contains caffeine', cared: true });
    }
  }

  if (hasIngredients) {
    const items = itemsWithout(ingredients, []);
    for (const term of ULTRA_PROCESSED_TERMS) {
      if (items.some((item) => termRegex(term).test(item))) {
        step4.push({ weight: 40, code: 'ultra_processed', reason: `Ultra-processed: contains ${term}`, cared: false });
      }
    }
    for (const e of [...additives].sort((a, b) => a - b)) {
      if (SWEETENER_E.has(e)) {
        step4.push({ weight: 40, code: 'ultra_processed', reason: `Ultra-processed: contains sweetener E${e}`, cared: false });
      }
    }
  }

  if (step4.length >= 2 || step4.some((f) => f.cared)) {
    const win = highest(step4);
    return {
      status: 'amber',
      reason: win.reason,
      code: win.code,
      nutrients: readings,
      saltWorking,
      allergenWarning,
      swapsBlocked: false,
    };
  }

  // --- Safety guard: allergen panel not verified ---------------------------
  if (!product.allergenPanelVerified) {
    return {
      status: 'cant_verify',
      reason: "Can't verify allergens, check the label",
      code: 'allergen_unverified',
      nutrients: readings,
      saltWorking,
      allergenWarning,
      swapsBlocked: true,
    };
  }

  // --- Step 5: green -------------------------------------------------------
  return {
    status: 'green',
    reason: 'No concerns found for this profile',
    code: 'green',
    nutrients: readings,
    saltWorking,
    allergenWarning,
    swapsBlocked: false,
  };
}

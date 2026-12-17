// Deterministic cosmetics / personal care verdict engine (brief section 7).
// Uses the INCI ingredient list only; no nutrient bands.

import { ALLERGY_LABELS, type Allergy, type ProfileData } from './profile';

export type CosmeticStatus = 'red' | 'amber' | 'green' | 'cant_verify';

export interface CosmeticVerdict {
  status: CosmeticStatus;
  reason: string;
  code: string;
  notes: string[];
  allergenWarning: string | null;
  swapsBlocked: boolean;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasTerm(text: string, term: string): boolean {
  return new RegExp(`\\b${escapeRegExp(term)}`).test(text);
}

const IGNORE_PHRASES = ['fragrance-free', 'fragrance free', 'unscented', 'parfum-free', 'parfum free', 'sans parfum'];

/** Splits an INCI list into items, skipping items declared fragrance-free or unscented. */
function inciItems(ingredients: string): string[] {
  return ingredients
    .toLowerCase()
    .split(/[,;.]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !IGNORE_PHRASES.some((p) => s.includes(p)));
}

const INCI_ALLERGEN_TERMS: Record<Allergy, string[]> = {
  gluten: ['triticum', 'hordeum', 'secale', 'avena', 'wheat', 'barley', 'rye', 'oat', 'hydrolyzed wheat'],
  milk: ['lactis', 'casein', 'whey', 'milk', 'lactose', 'lactalbumin', 'lactoferrin'],
  egg: ['egg', 'albumen', 'ovalbumin', 'ovoalbumin', 'lysozyme'],
  peanut: ['arachis', 'peanut', 'groundnut'],
  tree_nuts: ['prunus amygdalus', 'prunus dulcis', 'almond', 'juglans', 'walnut', 'corylus', 'hazelnut', 'anacardium', 'cashew', 'pistacia', 'pistachio', 'macadamia', 'macadamia', 'nuts'],
  soy: ['glycine soja', 'glycine max', 'soja', 'soy', 'soybean', 'soybean'],
  sesame: ['sesamum', 'sesame', 'sesame seed'],
  fish: ['fish', 'marine collagen', 'caviar', 'roe'],
  shellfish: ['shellfish', 'crustacean', 'prawn', 'shrimp', 'crab', 'lobster', 'oyster', 'mussel', 'clam', 'scallop'],
};

const MI_MCI_TERMS = ['methylisothiazolinone', 'methylchloroisothiazolinone', 'kathon'];

const FRAGRANCE_TERMS = [
  'parfum', 'fragrance', 'aroma', 'linalool', 'limonene', 'geraniol', 'citral', 'eugenol', 'coumarin',
  'cinnamal', 'cinnamyl alcohol', 'hydroxycitronellal', 'isoeugenol', 'benzyl alcohol', 'benzyl benzoate',
  'benzyl salicylate', 'benzyl cinnamate', 'farnesol', 'hexyl cinnamal', 'citronellol', 'amyl cinnamal',
  'anisyl alcohol', 'butylphenyl methylpropional', 'alpha-isomethyl ionone', 'evernia prunastri',
  'evernia furfuracea', 'hydroxyisohexyl 3-cyclohexene carboxaldehyde', 'methyl 2-octynoate',
];

const FORMALDEHYDE_TERMS = [
  'dmdm hydantoin', 'quaternium-15', 'imidazolidinyl urea', 'diazolidinyl urea', 'bronopol',
  '2-bromo-2-nitropropane-1,3-diol', 'benzylhemiformal', 'sodium hydroxymethylglycinate',
];

const LANOLIN_TERMS = ['lanolin', 'lanolin alcohol', 'cera lanae', 'adeps lanae'];

function findInItems(items: string[], terms: string[]): string | null {
  for (const term of terms) {
    if (items.some((item) => hasTerm(item, term))) return term;
  }
  return null;
}

function triggerTermsFor(food: string): string[] {
  const f = food.trim().toLowerCase();
  if (!f) return [];
  const terms = [f];
  for (const allergy of Object.keys(INCI_ALLERGEN_TERMS) as Allergy[]) {
    if (ALLERGY_LABELS[allergy].toLowerCase() === f || allergy === f || (allergy === 'tree_nuts' && f === 'nuts')) {
      terms.push(...INCI_ALLERGEN_TERMS[allergy]);
    }
  }
  return terms;
}

export function evaluateCosmetic(ingredients: string | null, profile: ProfileData): CosmeticVerdict {
  const base = { notes: [] as string[], allergenWarning: null as string | null, swapsBlocked: false };
  if (!ingredients || !ingredients.trim()) {
    return {
      ...base,
      status: 'cant_verify',
      reason: "Can't verify, check the label",
      code: 'no_ingredients',
      swapsBlocked: true,
    };
  }

  const items = inciItems(ingredients);
  const hasEczema = profile.conditions.includes('eczema');

  // Step 1: red — allergen on this person's list, or a confirmed trigger.
  for (const allergen of profile.allergies) {
    const hit = findInItems(items, INCI_ALLERGEN_TERMS[allergen]);
    if (hit) {
      const name = ALLERGY_LABELS[allergen];
      return {
        ...base,
        status: 'red',
        reason: `${name} allergy: contains ${hit}`,
        code: 'allergen',
      };
    }
  }
  for (const trigger of profile.triggerFoods) {
    if (trigger.status !== 'confirmed') continue;
    const hit = findInItems(items, triggerTermsFor(trigger.food));
    if (hit) {
      return {
        ...base,
        status: 'red',
        reason: `Confirmed trigger food: ${trigger.food} is in the ingredients`,
        code: 'trigger_confirmed',
      };
    }
  }

  const miHit = findInItems(items, MI_MCI_TERMS);
  const fragranceHit = findInItems(items, FRAGRANCE_TERMS);
  const formalHit = findInItems(items, FORMALDEHYDE_TERMS);
  const lanolinHit = findInItems(items, LANOLIN_TERMS);

  // Step 2: red for eczema profiles — MI/MCI (Kathon).
  if (hasEczema && miHit) {
    return {
      ...base,
      status: 'red',
      reason: `Eczema: contains MI/MCI (${miHit})`,
      code: 'eczema_mi_mci',
    };
  }

  // Step 3: amber for eczema profiles — fragrance, formaldehyde releasers, lanolin, suspected trigger.
  if (hasEczema) {
    if (fragranceHit) {
      return { ...base, status: 'amber', reason: `Eczema: contains fragrance (${fragranceHit})`, code: 'eczema_fragrance' };
    }
    if (formalHit) {
      return { ...base, status: 'amber', reason: `Eczema: contains a formaldehyde releaser (${formalHit})`, code: 'eczema_formaldehyde' };
    }
    if (lanolinHit) {
      return { ...base, status: 'amber', reason: `Eczema: contains lanolin`, code: 'eczema_lanolin' };
    }
    for (const trigger of profile.triggerFoods) {
      if (trigger.status !== 'suspected') continue;
      const hit = findInItems(items, triggerTermsFor(trigger.food));
      if (hit) {
        return {
          ...base,
          status: 'amber',
          reason: `Suspected trigger: ${trigger.food}. Talk to a doctor before cutting it out.`,
          code: 'trigger_suspected',
        };
      }
    }
  }

  // Step 4: green. For profiles without eczema, MI/MCI and fragrance are notes only.
  const notes: string[] = [];
  if (!hasEczema) {
    if (miHit) notes.push(`Contains MI/MCI (${miHit}), a common eczema trigger`);
    if (fragranceHit) notes.push(`Contains fragrance (${fragranceHit})`);
    if (formalHit) notes.push(`Contains a formaldehyde releaser (${formalHit})`);
    if (lanolinHit) notes.push('Contains lanolin');
  }

  return {
    ...base,
    notes,
    status: 'green',
    reason: 'No concerns found for this profile',
    code: 'green',
  };
}

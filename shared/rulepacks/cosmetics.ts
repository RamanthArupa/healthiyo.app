// Cosmetics / personal care rule pack (brief section 7).
// Uses the INCI ingredient list only; no nutrient bands.
// Deterministic: no model ever decides safety.

import { ALLERGY_LABELS, type Allergy, type ProfileData } from '../profile';
import type { PackFinding, RulePack } from './types';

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
  celery: ['celery', 'apium graveolens', 'celeriac'],
  mustard: ['mustard', 'brassica nigra', 'sinapis alba'],
  lupin: ['lupin', 'lupine', 'lupinus'],
  molluscs: ['mollusc', 'squid', 'octopus', 'cuttlefish', 'snail', 'escargot'],
  sulphites: ['sulphite', 'sulfite', 'metabisulphite', 'metabisulfite', 'sodium sulfite', 'sodium sulphite'],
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

// ---------------------------------------------------------------------------
// The packs
// ---------------------------------------------------------------------------

/** Allergies: INCI allergen names (step 1, red). */
const allergens: RulePack<string | null> = {
  id: 'cosmetic-allergens',
  appliesTo: (profile) => profile.allergies.length > 0,
  findings(ingredients, profile) {
    if (!ingredients || !ingredients.trim()) return [];
    const items = inciItems(ingredients);
    for (const allergen of profile.allergies) {
      const hit = findInItems(items, INCI_ALLERGEN_TERMS[allergen]);
      if (hit) {
        const name = ALLERGY_LABELS[allergen];
        return [{ step: 1, weight: 100, cared: true, status: 'red', code: 'allergen', reason: `${name} allergy: contains ${hit}` }];
      }
    }
    return [];
  },
};

/** Trigger foods: confirmed is red (step 1), suspected is amber (step 3). */
const triggers: RulePack<string | null> = {
  id: 'cosmetic-triggers',
  appliesTo: (profile) => profile.triggerFoods.length > 0,
  findings(ingredients, profile) {
    if (!ingredients || !ingredients.trim()) return [];
    const items = inciItems(ingredients);
    const out: PackFinding[] = [];
    for (const trigger of profile.triggerFoods) {
      const hit = findInItems(items, triggerTermsFor(trigger.food));
      if (!hit) continue;
      if (trigger.status === 'confirmed') {
        out.push({ step: 1, weight: 100, cared: true, status: 'red', code: 'trigger_confirmed', reason: `Confirmed trigger food: ${trigger.food} is in the ingredients` });
      } else {
        out.push({ step: 3, weight: 70, cared: true, status: 'amber', code: 'trigger_suspected', reason: `Suspected trigger: ${trigger.food}. Talk to a doctor before cutting it out.` });
      }
    }
    return out;
  },
};

/** Eczema: MI/MCI red (step 2); fragrance, formaldehyde releasers and lanolin amber (step 3). */
const eczema: RulePack<string | null> = {
  id: 'cosmetic-eczema',
  appliesTo: (profile) => profile.conditions.includes('eczema'),
  findings(ingredients) {
    if (!ingredients || !ingredients.trim()) return [];
    const items = inciItems(ingredients);
    const out: PackFinding[] = [];
    const miHit = findInItems(items, MI_MCI_TERMS);
    if (miHit) {
      out.push({ step: 2, weight: 100, cared: true, status: 'red', code: 'eczema_mi_mci', reason: `Eczema: contains MI/MCI (${miHit})` });
      return out;
    }
    const fragranceHit = findInItems(items, FRAGRANCE_TERMS);
    if (fragranceHit) {
      out.push({ step: 3, weight: 70, cared: true, status: 'amber', code: 'eczema_fragrance', reason: `Eczema: contains fragrance (${fragranceHit})` });
    }
    const formalHit = findInItems(items, FORMALDEHYDE_TERMS);
    if (formalHit) {
      out.push({ step: 3, weight: 70, cared: true, status: 'amber', code: 'eczema_formaldehyde', reason: `Eczema: contains a formaldehyde releaser (${formalHit})` });
    }
    const lanolinHit = findInItems(items, LANOLIN_TERMS);
    if (lanolinHit) {
      out.push({ step: 3, weight: 70, cared: true, status: 'amber', code: 'eczema_lanolin', reason: 'Eczema: contains lanolin' });
    }
    return out;
  },
};

/** Notes for profiles without eczema: MI/MCI, fragrance, formaldehyde releasers, lanolin (step 4, green). */
const notes: RulePack<string | null> = {
  id: 'cosmetic-notes',
  appliesTo: (profile) => !profile.conditions.includes('eczema'),
  findings(ingredients) {
    if (!ingredients || !ingredients.trim()) return [];
    const items = inciItems(ingredients);
    const out: PackFinding[] = [];
    const miHit = findInItems(items, MI_MCI_TERMS);
    if (miHit) out.push({ step: 4, weight: 40, cared: false, status: 'green', code: 'note_mi_mci', reason: `Contains MI/MCI (${miHit}), a common eczema trigger` });
    const fragranceHit = findInItems(items, FRAGRANCE_TERMS);
    if (fragranceHit) out.push({ step: 4, weight: 40, cared: false, status: 'green', code: 'note_fragrance', reason: `Contains fragrance (${fragranceHit})` });
    const formalHit = findInItems(items, FORMALDEHYDE_TERMS);
    if (formalHit) out.push({ step: 4, weight: 40, cared: false, status: 'green', code: 'note_formaldehyde', reason: `Contains a formaldehyde releaser (${formalHit})` });
    const lanolinHit = findInItems(items, LANOLIN_TERMS);
    if (lanolinHit) out.push({ step: 4, weight: 40, cared: false, status: 'green', code: 'note_lanolin', reason: 'Contains lanolin' });
    return out;
  },
};

/**
 * Cosmetics rule packs in collection order. Pack order preserves the original
 * engine's first-match-wins order within a step.
 */
export const COSMETIC_PACKS: RulePack<string | null>[] = [allergens, eczema, triggers, notes];

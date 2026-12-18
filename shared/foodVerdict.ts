// Deterministic food verdict engine (brief section 6).
// Thin engine: collects findings from the rule packs in shared/rulepacks/
// and keeps the original first-match-wins step order and weights.

import type { ProfileData } from './profile';
import {
  FOOD_PACKS,
  mayContainWarning,
  nutrientReadings,
  type FoodProduct,
  type NutrientReading,
  type VerdictStatus,
} from './rulepacks/core-food';
import type { PackFinding } from './rulepacks/types';

export * from './rulepacks/core-food';

export interface FoodVerdict {
  status: VerdictStatus;
  reason: string;
  code: string;
  nutrients: NutrientReading[];
  saltWorking?: string;
  allergenWarning: string | null;
  swapsBlocked: boolean;
}

/** Highest weight wins; the first finding wins a tie. */
function highest(findings: PackFinding[]): PackFinding {
  return findings.reduce((best, f) => (f.weight > best.weight ? f : best), findings[0]);
}

export function evaluateFood(product: FoodProduct, profile: ProfileData): FoodVerdict {
  const { readings, saltWorking } = nutrientReadings(product, profile);
  const base = { nutrients: readings, saltWorking };
  const findings = FOOD_PACKS.filter((p) => p.appliesTo(profile)).flatMap((p) => p.findings(product, profile));
  const at = (step: PackFinding['step'], status: PackFinding['status']) =>
    findings.filter((f) => f.step === step && f.status === status);

  // --- Steps 1 to 3: first matching red step gives the verdict ----------------
  for (const step of [1, 2, 3] as const) {
    const reds = at(step, 'red');
    if (reds.length > 0) {
      const win = highest(reds);
      return { status: 'red', reason: win.reason, code: win.code, ...base, allergenWarning: null, swapsBlocked: false };
    }
  }

  // --- Safety guard: no nutrient values and nothing red ----------------------
  if (readings.length === 0) {
    return {
      status: 'no_data',
      reason: 'Photograph the panel for a verdict',
      code: 'no_data',
      ...base,
      allergenWarning: null,
      swapsBlocked: false,
    };
  }

  // --- Watchlist additives: amber on their own (still step 3) -----------------
  const watchlist = at(3, 'amber');
  if (watchlist.length > 0) {
    const win = highest(watchlist);
    return { status: 'amber', reason: win.reason, code: win.code, ...base, allergenWarning: null, swapsBlocked: false };
  }

  // --- Step 4: amber when two or more findings, or one the profile cares about
  const step4 = at(4, 'amber');
  const allergenWarning = mayContainWarning(product, profile);
  if (step4.length >= 2 || step4.some((f) => f.cared)) {
    const win = highest(step4);
    return { status: 'amber', reason: win.reason, code: win.code, ...base, allergenWarning, swapsBlocked: false };
  }

  // --- Safety guard: allergen panel not verified -----------------------------
  if (!product.allergenPanelVerified) {
    return {
      status: 'cant_verify',
      reason: "Can't verify allergens, check the label",
      code: 'allergen_unverified',
      ...base,
      allergenWarning,
      swapsBlocked: true,
    };
  }

  // --- Step 5: green ---------------------------------------------------------
  return {
    status: 'green',
    reason: 'No concerns found for this profile',
    code: 'green',
    ...base,
    allergenWarning,
    swapsBlocked: false,
  };
}

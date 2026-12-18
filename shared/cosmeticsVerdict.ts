// Deterministic cosmetics / personal care verdict engine (brief section 7).
// Thin engine: collects findings from the rule packs in shared/rulepacks/
// and keeps the original first-match-wins order and weights.

import type { ProfileData } from './profile';
import { COSMETIC_PACKS } from './rulepacks/cosmetics';
import type { PackFinding } from './rulepacks/types';

export type CosmeticStatus = 'red' | 'amber' | 'green' | 'cant_verify';

export interface CosmeticVerdict {
  status: CosmeticStatus;
  reason: string;
  code: string;
  notes: string[];
  allergenWarning: string | null;
  swapsBlocked: boolean;
}

/** Highest weight wins; the first finding wins a tie. */
function highest(findings: PackFinding[]): PackFinding {
  return findings.reduce((best, f) => (f.weight > best.weight ? f : best), findings[0]);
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

  const findings = COSMETIC_PACKS.filter((p) => p.appliesTo(profile)).flatMap((p) => p.findings(ingredients, profile));
  const at = (step: PackFinding['step'], status: PackFinding['status']) =>
    findings.filter((f) => f.step === step && f.status === status);

  // Steps 1 and 2: first matching red step gives the verdict.
  for (const step of [1, 2] as const) {
    const reds = at(step, 'red');
    if (reds.length > 0) {
      const win = highest(reds);
      return { ...base, status: 'red', reason: win.reason, code: win.code };
    }
  }

  // Step 3: first matching amber finding gives the verdict.
  const ambers = at(3, 'amber');
  if (ambers.length > 0) {
    const win = highest(ambers);
    return { ...base, status: 'amber', reason: win.reason, code: win.code };
  }

  // Step 4: green. Note findings never change the verdict.
  return { ...base, notes: at(4, 'green').map((f) => f.reason), status: 'green', reason: 'No concerns found for this profile', code: 'green' };
}

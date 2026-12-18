// Rule pack contract shared by the food and cosmetics engines.
// A pack is pure data + pure functions: no I/O, no model calls.

import type { ProfileData } from '../profile';

/** Verdict step the finding belongs to (brief sections 6 and 7). */
export type PackStep = 1 | 2 | 3 | 4 | 5;

/** 'green' findings are notes only: they never change the verdict. */
export type PackStatus = 'red' | 'amber' | 'green';

export interface PackFinding {
  step: PackStep;
  /** Within a step, the highest-weight finding gives the single reason. */
  weight: number;
  /** True when the finding matters to this profile (see brief section 6, step 4). */
  cared: boolean;
  status: PackStatus;
  code: string;
  reason: string;
}

export interface RulePack<P> {
  id: string;
  /** Whether this pack's rules can produce findings for the profile. */
  appliesTo(profile: ProfileData): boolean;
  /** All findings the pack's rules produce for the product, in pack order. */
  findings(product: P, profile: ProfileData): PackFinding[];
}

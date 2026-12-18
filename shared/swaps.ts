// Swap candidates for the shelf scan. The swaps engine itself is not built yet.
// TODO(sponsored): when it lands, a sponsored candidate may only be reordered
// within an equal rank AFTER the rules qualify it (swapQualifies below), the
// UI must show a "Sponsored" tag on such candidates, and reordering only
// happens when SPONSORED_ENABLED=true (see .env.example / render.yaml).

import type { VerdictStatus } from './foodVerdict';
import { swapQualifies } from './household';

export interface SwapCandidate {
  barcode: string;
  name: string;
  /** Per-profile verdicts, aligned with the original scan's profiles. */
  verdicts: VerdictStatus[];
  /** Sponsor placement flag. Never affects qualification. */
  sponsored?: boolean;
}

/** The rules qualify a swap; sponsored never does. A sponsored product that fails the rules is never shown. */
export function qualifiesAsSwap(original: VerdictStatus[], candidate: SwapCandidate): boolean {
  return swapQualifies(original, candidate.verdicts);
}

/** The swap list a user may see: qualified candidates only, sponsored or not. */
export function visibleSwaps(original: VerdictStatus[], candidates: SwapCandidate[]): SwapCandidate[] {
  return candidates.filter((c) => qualifiesAsSwap(original, c));
}

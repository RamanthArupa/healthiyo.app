// Swap candidates for the shelf scan. Sourced from the same product databases
// (Open Food Facts / Open Beauty Facts) by the scanned product's category,
// then qualified and ranked by the household rule. Sponsors never affect
// qualification: a sponsored candidate may only be reordered within an equal
// rank after the rules qualify it, only when SPONSORED_ENABLED=true, and the
// UI must show a "Sponsored" tag on such candidates.

import type { VerdictStatus } from './foodVerdict';
import { STRICTNESS, swapQualifies } from './household';

export interface SwapCandidate {
  barcode: string;
  name: string;
  brand: string | null;
  imageUrl?: string | null;
  /** Per-profile verdicts, aligned with the original scan's profiles. */
  verdicts: VerdictStatus[];
  /** Sponsor placement flag. Never affects qualification. */
  sponsored?: boolean;
}

export interface RankedSwap extends SwapCandidate {
  /** How many profiles are strictly better off than with the original. */
  improved: number;
}

/** Swaps are blocked when anyone's verdict on the original could not be checked. */
export function swapsAllowed(original: VerdictStatus[]): boolean {
  return original.every((s) => s !== 'cant_verify' && s !== 'mismatch');
}

export interface NutrientNumbers {
  salt?: number | null;
  sugars?: number | null;
  fat?: number | null;
  saturates?: number | null;
}

const BAND_RANK: Record<string, number> = { green: 0, amber: 1, red: 2 };

/**
 * One-line delta for the deciding nutrient: the strictest-banded nutrient on
 * the original scan (red before amber before green) that the swap lowers,
 * e.g. "-63% salt". Null when no nutrient is lowered.
 */
export function swapDeltaText(
  readings: { nutrient: string; value: number; band: string }[],
  candidate: NutrientNumbers,
): string | null {
  const ordered = [...readings].sort((a, b) => (BAND_RANK[b.band] ?? 0) - (BAND_RANK[a.band] ?? 0));
  for (const r of ordered) {
    const cand = candidate[r.nutrient as keyof NutrientNumbers];
    if (typeof cand !== 'number' || !Number.isFinite(cand) || r.value <= 0) continue;
    const pct = Math.round(((cand - r.value) / r.value) * 100);
    if (pct < 0) return `${pct}% ${r.nutrient}`;
  }
  return null;
}

/**
 * Qualify, then rank. Rank is the candidate's strictest household status
 * (higher is better), then how many profiles it improves; equal ranks keep
 * source order. A candidate that improves nobody is dropped — an identical
 * verdict is not a swap.
 */
export function rankSwaps(
  original: VerdictStatus[],
  candidates: SwapCandidate[],
  opts: { sponsoredEnabled?: boolean } = {},
): RankedSwap[] {
  const ranked: RankedSwap[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!swapQualifies(original, c.verdicts)) continue;
    const improved = c.verdicts.reduce((n, s, j) => n + (STRICTNESS[s] > STRICTNESS[original[j]] ? 1 : 0), 0);
    if (improved === 0) continue;
    ranked.push({ ...c, improved });
  }

  return ranked.sort((a, b) => {
    const worstA = Math.min(...a.verdicts.map((s) => STRICTNESS[s]));
    const worstB = Math.min(...b.verdicts.map((s) => STRICTNESS[s]));
    if (worstA !== worstB) return worstB - worstA;
    if (a.improved !== b.improved) return b.improved - a.improved;
    if (opts.sponsoredEnabled && Boolean(a.sponsored) !== Boolean(b.sponsored)) {
      return a.sponsored ? -1 : 1; // within an equal rank only
    }
    return 0; // stable sort keeps source order
  });
}

/** The swap list a user may see: qualified candidates only, sponsored or not. */
export function visibleSwaps(original: VerdictStatus[], candidates: SwapCandidate[]): SwapCandidate[] {
  return candidates.filter((c) => qualifiesAsSwap(original, c));
}

/** The rules qualify a swap; sponsored never does. A sponsored product that fails the rules is never shown. */
export function qualifiesAsSwap(original: VerdictStatus[], candidate: SwapCandidate): boolean {
  return swapQualifies(original, candidate.verdicts);
}

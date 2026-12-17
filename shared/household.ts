// Household view (brief section 8): one scan, one verdict per profile.

import type { VerdictStatus } from './foodVerdict';

export const STRICTNESS: Record<VerdictStatus, number> = {
  mismatch: 0,
  no_data: 1,
  red: 2,
  cant_verify: 3,
  amber: 4,
  green: 5,
};

export const STATUS_WORDS: Record<VerdictStatus, string> = {
  mismatch: 'Mismatch',
  no_data: 'No data',
  red: 'Red',
  cant_verify: "Can't verify",
  amber: 'Amber',
  green: 'Green',
};

export interface VerdictLike {
  status: VerdictStatus;
  reason: string;
}

export interface HouseholdCard<T extends VerdictLike = VerdictLike> {
  profileId: string;
  label: string;
  verdict: T;
}

export interface HouseholdView<T extends VerdictLike = VerdictLike> {
  cards: HouseholdCard<T>[];
  /** Strictest verdict (first profile wins a tie). */
  strictest: T;
  strictestProfileId: string;
  /** Profile nickname named in the headline, or "everyone". */
  subject: string;
  everyoneSame: boolean;
  headline: string;
}

export function isStricter(a: VerdictStatus, b: VerdictStatus): boolean {
  return STRICTNESS[a] < STRICTNESS[b];
}

export function buildHousehold<T extends VerdictLike>(
  profiles: { id: string; label: string }[],
  evaluate: (profile: { id: string; label: string }, index: number) => T,
): HouseholdView<T> | null {
  if (profiles.length === 0) return null;

  const cards: HouseholdCard<T>[] = profiles.map((p, i) => ({
    profileId: p.id,
    label: p.label,
    verdict: evaluate(p, i),
  }));

  let strictestCard = cards[0];
  for (const card of cards) {
    if (isStricter(card.verdict.status, strictestCard.verdict.status)) {
      strictestCard = card;
    }
  }

  const everyoneSame = cards.every(
    (c) => c.verdict.status === cards[0].verdict.status && c.verdict.reason === cards[0].verdict.reason,
  );
  const subject = everyoneSame ? 'everyone' : strictestCard.label;
  const headline = `${STATUS_WORDS[strictestCard.verdict.status]} for ${subject}`;

  return {
    cards,
    strictest: strictestCard.verdict,
    strictestProfileId: strictestCard.profileId,
    subject,
    everyoneSame,
    headline,
  };
}

/**
 * Swap rule: a candidate qualifies only if nobody gets red or can't-verify,
 * and nobody ends up worse off than with the original.
 */
export function swapQualifies(original: VerdictStatus[], candidate: VerdictStatus[]): boolean {
  if (original.length !== candidate.length) return false;
  return candidate.every((status, i) => {
    if (status === 'red' || status === 'cant_verify') return false;
    return STRICTNESS[status] >= STRICTNESS[original[i]];
  });
}

// Pure analytics helpers shared by the admin dashboard and tests.
// Aggregates only; k-anonymity: any group under 5 households shows as "<5".

export const K_ANON_MIN = 5;

/** "12" or "<5" when the group is too small to show. */
export function kAnon(count: number): string {
  return count >= K_ANON_MIN ? String(count) : '<5';
}

export function isSuppressed(count: number): boolean {
  return count < K_ANON_MIN;
}

/** p50 / p95 over latency samples (nearest-rank method). */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

export interface DeltaSpec {
  /** True when a LOWER value is the better outcome (cost, latency, error rate). */
  lowerIsBetter?: boolean;
}

/** Delta direction: 'up' | 'down' | 'flat' plus whether it is good or bad. */
export function deltaDirection(value: number, prev: number, spec: DeltaSpec = {}): {
  direction: 'up' | 'down' | 'flat';
  good: boolean;
} {
  if (prev === value) return { direction: 'flat', good: true };
  const up = value > prev;
  const direction = up ? 'up' : 'down';
  const good = spec.lowerIsBetter ? !up : up;
  return { direction, good };
}

/**
 * Week-2 cohort maths: a repeat scan counts when it happened at least 7 days
 * and strictly less than 14 days after the household's first scan.
 * Day 6 -> no, day 7 -> yes, day 13 -> yes, day 14 -> no.
 */
export function isWeek2Repeat(firstScanMs: number, repeatScanMs: number): boolean {
  const DAY = 86_400_000;
  const delta = repeatScanMs - firstScanMs;
  return delta >= 7 * DAY && delta < 14 * DAY;
}

/** Week-3 window: 14 to 20 days (day 20 excluded). */
export function isWeek3Repeat(firstScanMs: number, repeatScanMs: number): boolean {
  const DAY = 86_400_000;
  const delta = repeatScanMs - firstScanMs;
  return delta >= 14 * DAY && delta < 21 * DAY;
}

/** Percentage text with k-anonymity: "<5" when a group in the ratio is too small. */
export function pctText(numerator: number, denominator: number): string {
  if (isSuppressed(denominator)) return '<5';
  if (denominator === 0) return '0%';
  if (numerator > 0 && isSuppressed(numerator)) return '<5';
  return `${Math.round((100 * numerator) / denominator)}%`;
}

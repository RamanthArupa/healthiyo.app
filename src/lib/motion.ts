// Verdict burst rule: celebrate ONLY an all-green household result.
// Red and amber get the calm fade; can't verify / no data / mismatch get nothing.

const BURST_STATUSES = new Set(['green']);

export function shouldPlayBurst(statuses: string[]): boolean {
  return statuses.length > 0 && statuses.every((s) => BURST_STATUSES.has(s));
}

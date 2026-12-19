// Pay-as-you-go credits rules (brief section 11). Shared by browser and server.

export const SIGNUP_CREDITS = 20;
export const MONTHLY_CREDITS = 5;

export interface Pack {
  id: string;
  credits: number;
  /** Smallest currency unit (USD cents). */
  amount: number;
  priceLabel: string;
}

export const PACKS: Pack[] = [
  { id: 'pack_60', credits: 60, amount: 499, priceLabel: '$4.99' },
  { id: 'pack_200', credits: 200, amount: 999, priceLabel: '$9.99' },
  { id: 'pack_500', credits: 500, amount: 1999, priceLabel: '$19.99' },
];

export function packById(id: string): Pack | undefined {
  return PACKS.find((p) => p.id === id);
}

/**
 * Ledger ref for a scan: scan:<barcode or label name>:<UTC hour>.
 * Scanning the same product again within the same hour is free.
 */
export function scanRef(key: string, date: Date = new Date()): string {
  const hour = date.toISOString().slice(0, 13); // YYYY-MM-DDTHH in UTC
  const cleaned = key.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
  return `scan:${cleaned}:${hour}`;
}

/**
 * Label names come from a model read and vary slightly between photos
 * (case, punctuation, spacing). Keep letters and digits only so a slightly
 * different reading of the same product is not charged twice.
 */
export function labelNameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 80);
}

/** Ledger ref for a label read: the barcode when we have one (same product this hour), else the normalised name. */
export function labelScanRef(barcode: string | null | undefined, name: string, date: Date = new Date()): string {
  return scanRef(barcode && barcode.trim() ? barcode : labelNameKey(name), date);
}

const CREDIT_REASON_WORDS: Record<string, string> = {
  signup: 'Sign-up bonus',
  monthly: 'Monthly free',
  scan: 'Scan',
  menu_unlock: 'Menu check',
  purchase: 'Purchase',
  refund: 'Refund',
  adjust: 'Adjustment',
};

/** Plain words for a credit_ledger reason. */
export function creditReasonWords(reason: string): string {
  return CREDIT_REASON_WORDS[reason] ?? reason;
}

export interface ScanGateResult {
  status: 'already_paid' | 'paid' | 'insufficient';
  balance: number;
}

export type GateReason = 'already_paid' | 'paid' | 'free_red' | 'locked';

export interface GateDecision {
  unlocked: boolean;
  reason: GateReason;
  balance: number;
}

/**
 * Turns the scan_gate outcome into the final gate. "Red is never hidden":
 * when credits run out, any red verdict still shows the full result for free.
 */
export function decideScanGate(gate: ScanGateResult, anyRed: boolean): GateDecision {
  if (gate.status === 'already_paid') return { unlocked: true, reason: 'already_paid', balance: gate.balance };
  if (gate.status === 'paid') return { unlocked: true, reason: 'paid', balance: gate.balance };
  if (anyRed) return { unlocked: true, reason: 'free_red', balance: gate.balance };
  return { unlocked: false, reason: 'locked', balance: gate.balance };
}

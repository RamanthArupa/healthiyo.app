import type { VerdictStatus } from '../../shared/foodVerdict';
import { api } from './supabase';

export interface SwapItem {
  barcode: string;
  name: string;
  brand: string | null;
  imageUrl?: string | null;
  verdicts: VerdictStatus[];
  sponsored?: boolean;
  improved: number;
  headline: string;
  statuses: { label: string; status: VerdictStatus; reason: string }[];
  /** One-line delta for the deciding nutrient, e.g. "-63% salt". */
  delta: string | null;
  nutrients: { salt: number | null; fat: number | null; sugars: number | null };
}

export interface SwapList {
  candidates: SwapItem[];
  blocked?: boolean;
  retryLater?: boolean;
}

/** "I'll buy this instead": free, records the swap on the latest scan of the original. */
export async function takeSwap(originalBarcode: string, swapBarcode: string): Promise<void> {
  const res = await api(`/api/swaps/${originalBarcode}/taken`, {
    method: 'POST',
    body: JSON.stringify({ swapBarcode }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? 'Could not save that swap, try again');
  }
}

import type { FoodProduct, FoodVerdict } from '../../shared/foodVerdict';
import type { HouseholdView } from '../../shared/household';
import { api } from './supabase';

export interface GateInfo {
  unlocked: boolean;
  reason: string;
  balance: number;
}

export interface LabelFieldRow {
  key: string;
  label: string;
  value: unknown;
  confidence: number;
  kept: boolean;
  dropped: boolean;
}

export interface LabelCall {
  model: string;
  served: string | null;
  kind: string;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
  latencyMs: number;
  escalated: boolean;
}

export interface LabelResponse {
  scanId: string;
  escalated: boolean;
  foldedOrHidden: boolean;
  fields: LabelFieldRow[];
  food: FoodProduct;
  kept: Record<string, unknown>;
  dropped: string[];
  comparison: { mismatch: boolean; verdictHeld: boolean; differences: string[] } | null;
  db: { name: string; brand: string | null; food: FoodProduct } | null;
  calls: LabelCall[];
  gate: GateInfo;
  household: HouseholdView<FoodVerdict> | null;
}

/** Response when the credit gate locks the result. Fields before the read are absent on the pre-model 402. */
export interface LabelLockedResponse {
  locked: true;
  /** Set when the label was rejected before reading: a label photo needs at least 1 credit. */
  reason?: 'no_credits';
  scanId?: string;
  escalated?: boolean;
  name?: string;
  gate?: GateInfo;
}

export type LabelApiResponse = LabelResponse | LabelLockedResponse;

export async function callLabelRead(
  images: { kind: string; dataUrl: string }[],
  barcode: string | null,
): Promise<LabelApiResponse> {
  const res = await api('/api/label/read', {
    method: 'POST',
    body: JSON.stringify({ images, barcode }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 402 && (body as { locked?: boolean }).locked) {
      return { locked: true, reason: 'no_credits' } as LabelLockedResponse;
    }
    throw new Error(body.error ?? `Label read failed (${res.status})`);
  }
  return (await res.json()) as LabelApiResponse;
}

import type { FoodProduct } from '../../shared/foodVerdict';
import { api } from './supabase';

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
}

export async function callLabelRead(
  images: { kind: string; dataUrl: string }[],
  barcode: string | null,
): Promise<LabelResponse> {
  const res = await api('/api/label/read', {
    method: 'POST',
    body: JSON.stringify({ images, barcode }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Label read failed (${res.status})`);
  }
  return (await res.json()) as LabelResponse;
}

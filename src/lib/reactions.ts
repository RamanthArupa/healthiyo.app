import { api, supabase } from './supabase';
import type { ReactionKind, ReactionRecord } from '../../shared/reactions';

export interface ReactionDraft {
  profileId?: string;
  foodName: string;
  source: 'scan' | 'homemade';
  barcode?: string | null;
  ingredients?: string[];
  labelIngredients?: string[];
  occurredOn?: string;
}

export interface ScanRow {
  id: string;
  profile_id: string;
  barcode: string | null;
  source: string;
  product: { name?: string; brand?: string | null; kind?: string; ingredients?: string | null } | null;
  verdict: { status?: string; reason?: string } | null;
  created_at: string;
}

function client() {
  if (!supabase) throw new Error('Supabase env vars are missing');
  return supabase;
}

export async function listReactions(): Promise<ReactionRecord[]> {
  const { data, error } = await client()
    .from('reactions')
    .select('id, profile_id, food_name, source, barcode, ingredients, kinds, hours_after, occurred_on, note')
    .order('occurred_on', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    foodName: row.food_name,
    source: row.source,
    barcode: row.barcode,
    ingredients: row.ingredients ?? [],
    kinds: (row.kinds ?? []) as ReactionKind[],
    hoursAfter: row.hours_after === null || row.hours_after === undefined ? null : Number(row.hours_after),
    occurredOn: row.occurred_on,
    note: row.note,
  }));
}

export async function createReaction(input: {
  profileId: string;
  foodName: string;
  source: 'scan' | 'homemade';
  barcode: string | null;
  ingredients: string[];
  kinds: ReactionKind[];
  hoursAfter: number | null;
  occurredOn: string;
  note: string | null;
}): Promise<void> {
  const { error } = await client().from('reactions').insert({
    profile_id: input.profileId,
    food_name: input.foodName.slice(0, 80),
    source: input.source,
    barcode: input.barcode,
    ingredients: input.ingredients,
    kinds: input.kinds,
    hours_after: input.hoursAfter,
    occurred_on: input.occurredOn,
    note: input.note ? input.note.slice(0, 300) : null,
  });
  if (error) throw error;
}

export async function listScans(): Promise<ScanRow[]> {
  const { data, error } = await client()
    .from('scans')
    .select('id, profile_id, barcode, source, product, verdict, created_at')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as ScanRow[];
}

async function deleteVia(path: string, fallback: string): Promise<void> {
  const res = await api(path, { method: 'DELETE' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? fallback);
  }
}

export function deleteScanApi(id: string): Promise<void> {
  return deleteVia(`/api/scans/${encodeURIComponent(id)}`, 'Could not delete that scan');
}

export function deleteReactionApi(id: string): Promise<void> {
  return deleteVia(`/api/reactions/${encodeURIComponent(id)}`, 'Could not delete that reaction');
}

export function clearHistoryApi(): Promise<void> {
  return deleteVia('/api/history', 'Could not clear the history');
}

import { supabase } from './supabase';
import { DEMO_PROFILES, emptyProfileData, normalizeProfileData, type ProfileData } from '../../shared/profile';

export interface ProfileRow {
  id: string;
  label: string;
  data: ProfileData;
  /** "This is me": at most one per owner (unique partial index). */
  is_self?: boolean;
}

function client() {
  if (!supabase) throw new Error('Supabase env vars are missing');
  return supabase;
}

export async function listProfiles(): Promise<ProfileRow[]> {
  const { data, error } = await client().from('profiles').select('id, label, data, is_self').order('created_at');
  if (error) throw error;
  return (data ?? []).map((row) => {
    const res = normalizeProfileData(row.data);
    return { id: row.id, label: row.label, data: res.ok ? res.data : emptyProfileData(), is_self: row.is_self === true };
  });
}

export async function createProfile(label: string, data: ProfileData, isSelf = false): Promise<string> {
  const { data: row, error } = await client().from('profiles').insert({ label, data, is_self: isSelf }).select('id').single();
  if (error) throw error;
  return String((row as { id: string }).id);
}

export async function updateProfile(id: string, label: string, data: ProfileData, isSelf?: boolean): Promise<void> {
  const patch: Record<string, unknown> = { label, data };
  if (isSelf !== undefined) patch.is_self = isSelf;
  const { error } = await client().from('profiles').update(patch).eq('id', id);
  if (error) throw error;
}

export async function deleteProfile(id: string): Promise<void> {
  const { error } = await client().from('profiles').delete().eq('id', id);
  if (error) throw error;
}

export async function addDemoProfiles(): Promise<void> {
  const rows = DEMO_PROFILES.map((p) => ({ label: p.label, data: p.data }));
  const { error } = await client().from('profiles').insert(rows);
  if (error) throw error;
}

/** Minimal client shape used by claimSelf (injected in tests). */
export interface SelfClient {
  from(table: string): {
    update(patch: Record<string, unknown>): {
      eq(col: string, val: unknown): PromiseLike<{ error: unknown }> & { neq(col: string, val: unknown): PromiseLike<{ error: unknown }> };
    };
  };
}

/**
 * Moves the "This is me" flag to one profile: clears it on the others FIRST,
 * then sets it on this one (the unique partial index rejects two at once).
 */
export async function claimSelf(profileId: string, db: SelfClient | null = supabase as unknown as SelfClient | null): Promise<void> {
  if (!db) throw new Error('Supabase env vars are missing');
  const clear = await db.from('profiles').update({ is_self: false }).eq('is_self', true).neq('id', profileId);
  if (clear.error) throw clear.error;
  const set = await db.from('profiles').update({ is_self: true }).eq('id', profileId);
  if (set.error) throw set.error;
}

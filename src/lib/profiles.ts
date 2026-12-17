import { supabase } from './supabase';
import { DEMO_PROFILES, emptyProfileData, normalizeProfileData, type ProfileData } from '../../shared/profile';

export interface ProfileRow {
  id: string;
  label: string;
  data: ProfileData;
}

function client() {
  if (!supabase) throw new Error('Supabase env vars are missing');
  return supabase;
}

export async function listProfiles(): Promise<ProfileRow[]> {
  const { data, error } = await client().from('profiles').select('id, label, data').order('created_at');
  if (error) throw error;
  return (data ?? []).map((row) => {
    const res = normalizeProfileData(row.data);
    return { id: row.id, label: row.label, data: res.ok ? res.data : emptyProfileData() };
  });
}

export async function createProfile(label: string, data: ProfileData): Promise<void> {
  const { error } = await client().from('profiles').insert({ label, data });
  if (error) throw error;
}

export async function updateProfile(id: string, label: string, data: ProfileData): Promise<void> {
  const { error } = await client().from('profiles').update({ label, data }).eq('id', id);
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

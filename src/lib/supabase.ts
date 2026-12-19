import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabase = url && key ? createClient(url, key) : null;

/** Returns the current user, creating an anonymous guest on first open. */
export async function ensureUser() {
  if (!supabase) throw new Error('Supabase env vars are missing');
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session.user;
  const { data: created, error } = await supabase.auth.signInAnonymously();
  if (error || !created.user) throw error ?? new Error('Anonymous sign-in failed');
  return created.user;
}

export async function signInWithGoogle(): Promise<void> {
  if (!supabase) throw new Error('Supabase env vars are missing');
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
  if (error) throw error;
}

export async function api(path: string, init: RequestInit = {}) {
  if (!supabase) throw new Error('Supabase env vars are missing');
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return fetch(path, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
}

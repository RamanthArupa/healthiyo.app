import { createClient } from '@supabase/supabase-js';
import { getCaptchaToken } from './captcha';

// import.meta.env is undefined when these modules are imported by node tests.
const env = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {}) as Record<string, string | undefined>;
const url = env.VITE_SUPABASE_URL;
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabase =
  url && key
    ? createClient(url, key, {
        auth: {
          flowType: 'pkce',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;

/** Returns the current user, creating an anonymous guest on first open (with a Turnstile token if configured). */
export async function ensureUser() {
  if (!supabase) throw new Error('Supabase env vars are missing');
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session.user;
  const captchaToken = await getCaptchaToken();
  const { data: created, error } = await supabase.auth.signInAnonymously(
    captchaToken ? { options: { captchaToken } } : undefined,
  );
  if (error || !created.user) throw error ?? new Error('Anonymous sign-in failed');
  return created.user;
}

export async function signInWithGoogle(): Promise<void> {
  if (!supabase) throw new Error('Supabase env vars are missing');
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/auth/callback` },
  });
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

// Client-side analytics events (fixed allowlist names only; owner comes from RLS).

import { supabase } from './supabase';

const APP_OPEN_KEY = 'healthiyo.app_open';

export async function logEvent(name: string, source?: string): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.from('events').insert({ name, source: source ?? null });
  } catch {
    // analytics must never break the app
  }
}

/** One app_open per browser session. */
export function logAppOpenOnce(): void {
  try {
    if (window.sessionStorage.getItem(APP_OPEN_KEY) === '1') return;
    window.sessionStorage.setItem(APP_OPEN_KEY, '1');
  } catch {
    // storage unavailable: still log once per load
  }
  void logEvent('app_open');
}

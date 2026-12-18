import { supabase } from './supabase';

/** Rule pack ids the user wants to be notified about. */
export async function listNotifyMe(): Promise<string[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('events').select('source').eq('name', 'notify_me');
  if (error) throw error;
  return (data ?? []).map((row: { source: string }) => row.source);
}

export async function setNotifyMe(source: string, on: boolean): Promise<void> {
  if (!supabase) throw new Error('Supabase env vars are missing');
  if (on) {
    const { error } = await supabase.from('events').insert({ name: 'notify_me', source });
    // Toggling on twice is fine (unique owner/name/source).
    if (error && error.code !== '23505') throw error;
  } else {
    const { error } = await supabase.from('events').delete().eq('name', 'notify_me').eq('source', source);
    if (error) throw error;
  }
}

import { supabase } from './supabase';

/** Opens WhatsApp with a pre-filled message. */
export function whatsappShare(url: string, text: string): void {
  const message = `${text} ${url}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
}

/** Native share when the browser has it, else wa.me. Returns which was used. */
export async function performShare(text: string, url: string): Promise<'native' | 'whatsapp' | 'cancelled'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ text, url });
      return 'native';
    } catch (err) {
      if ((err as { name?: string } | null)?.name === 'AbortError') return 'cancelled';
      // Any other failure falls back to WhatsApp.
    }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  return 'whatsapp';
}

/** Logs a share event. No text is stored. */
export async function logShare(source: 'native' | 'whatsapp'): Promise<void> {
  try {
    if (!supabase) return;
    await supabase.from('events').insert({ name: 'share', source });
  } catch {
    // quietly
  }
}

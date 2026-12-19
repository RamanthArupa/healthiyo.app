// /auth/callback: where Google sign-in / linking returns (PKCE ?code=…).
// Waits for the session, then hands back to the app with a toast.

import { useEffect, useState } from 'react';
import Sparkle from './Sparkle';
import { supabase } from '../lib/supabase';

interface Props {
  onDone: (result: { email: string | null; error: string | null }) => void;
}

export default function AuthCallback({ onDone }: Props) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errDesc = params.get('error_description') || params.get('error');
    if (errDesc) {
      setError(errDesc.replace(/\+/g, ' '));
      const t = window.setTimeout(() => onDone({ email: null, error: errDesc.replace(/\+/g, ' ') }), 1200);
      return () => window.clearTimeout(t);
    }
    let cancelled = false;
    void (async () => {
      try {
        if (!supabase) throw new Error('Supabase env vars are missing');
        // detectSessionInUrl may already have exchanged the code; check first.
        let { data } = await supabase.auth.getSession();
        const code = params.get('code');
        if (!data.session && code) {
          const exchanged = await supabase.auth.exchangeCodeForSession(code);
          if (exchanged.error) throw exchanged.error;
          data = { session: exchanged.data.session };
        }
        if (cancelled) return;
        const email = data.session?.user?.email ?? null;
        onDone({ email, error: null });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Sign-in did not complete. Try again.';
        console.warn('auth callback failed', (err as { code?: string } | null)?.code ?? err);
        if (!cancelled) {
          setError(message);
          window.setTimeout(() => onDone({ email: null, error: message }), 1200);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="welcome start-loader" style={{ minHeight: '100vh' }}>
      <img src="/brand/lockup-960.png" alt="Healthiyo" width={200} />
      <Sparkle size={72} label={error ?? 'Finishing sign-in…'} />
    </div>
  );
}

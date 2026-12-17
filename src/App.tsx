import { useEffect, useState } from 'react';
import { api, ensureUser, supabase } from './lib/supabase';

export default function App() {
  const [status, setStatus] = useState('Starting…');

  useEffect(() => {
    (async () => {
      if (!supabase) {
        setStatus('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to continue.');
        return;
      }
      try {
        const user = await ensureUser();
        setStatus(`Guest user ready: ${user.id}`);
        const res = await api('/api/hello');
        const body = await res.json();
        if (res.ok) setStatus(`Guest user ready: ${user.id} — ${body.message}`);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    })();
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem 1.25rem', maxWidth: 480, margin: '0 auto' }}>
      <h1 style={{ color: '#1f7a4d' }}>Healthiyo</h1>
      <p>Is this safe for my family?</p>
      <p role="status">{status}</p>
    </main>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { ensureUser, supabase } from './lib/supabase';
import { listProfiles, type ProfileRow } from './lib/profiles';
import Onboarding from './components/Onboarding';
import Profiles from './components/Profiles';
import Scan from './components/Scan';

type Tab = 'scan' | 'history' | 'profiles' | 'save';

const TABS: { id: Tab; label: string }[] = [
  { id: 'scan', label: 'Scan' },
  { id: 'history', label: 'History' },
  { id: 'profiles', label: 'Profiles' },
  { id: 'save', label: 'Save' },
];

export default function App() {
  const [status, setStatus] = useState('Starting…');
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>('profiles');
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [selectedId, setSelectedId] = useState<string>('everyone');
  const [editing, setEditing] = useState<ProfileRow | 'new' | null>(null);

  const loadProfiles = useCallback(async () => {
    const rows = await listProfiles();
    setProfiles(rows);
    setSelectedId((current) => (current === 'everyone' || rows.some((r) => r.id === current) ? current : 'everyone'));
    if (rows.length > 0) setTab((t) => (t === 'profiles' ? 'scan' : t));
  }, []);

  useEffect(() => {
    (async () => {
      if (!supabase) {
        setStatus('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to continue.');
        return;
      }
      try {
        const user = await ensureUser();
        setStatus(`Guest user ready: ${user.id}`);
        await loadProfiles();
        setReady(true);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [loadProfiles]);

  if (editing) {
    return (
      <Onboarding
        initial={editing === 'new' ? null : editing}
        onCancel={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void loadProfiles();
        }}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <strong>Healthiyo</strong>
          <span className="hint">Is this safe for my family?</span>
        </div>
        <label className="switcher">
          <span className="sr-only">Viewing for</span>
          <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            <option value="everyone">Everyone</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </header>

      <main className="content">
        {!ready && <p role="status">{status}</p>}

        {ready && tab === 'profiles' && (
          <Profiles
            profiles={profiles}
            onAdd={() => setEditing('new')}
            onEdit={(p) => setEditing(p)}
            onChanged={() => void loadProfiles()}
          />
        )}
        {ready && tab === 'scan' && (
          <Scan profiles={profiles} selectedId={selectedId} onSelect={setSelectedId} />
        )}
        {ready && tab === 'history' && (
          <div className="card">
            <h2>History</h2>
            <p>Scan and reaction history arrives in a later step.</p>
          </div>
        )}
        {ready && tab === 'save' && (
          <div className="card">
            <h2>Save your account</h2>
            <p>Saving your account and scan credits arrive in a later step.</p>
          </div>
        )}
        <footer className="attribution">
          Product data from Open Food Facts and Open Beauty Facts (ODbL). Not medical advice.
        </footer>
      </main>

      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={tab === t.id ? 'active' : ''}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

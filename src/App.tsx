import { useCallback, useEffect, useState } from 'react';
import { ensureUser, supabase } from './lib/supabase';
import { listProfiles, type ProfileRow } from './lib/profiles';
import { listReactions, type ReactionDraft, type ScanRow } from './lib/reactions';
import { splitLabelIngredients, type ReactionRecord } from '../shared/reactions';
import Onboarding from './components/Onboarding';
import Profiles from './components/Profiles';
import Scan from './components/Scan';
import History from './components/History';
import ReactionForm from './components/ReactionForm';
import RoutingPanel from './components/RoutingPanel';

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
  const [reactions, setReactions] = useState<ReactionRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>('everyone');
  const [editing, setEditing] = useState<ProfileRow | 'new' | null>(null);
  const [reactionDraft, setReactionDraft] = useState<ReactionDraft | null>(null);
  const [showRouting, setShowRouting] = useState(false);

  const loadProfiles = useCallback(async () => {
    const rows = await listProfiles();
    setProfiles(rows);
    setSelectedId((current) => (current === 'everyone' || rows.some((r) => r.id === current) ? current : 'everyone'));
    if (rows.length > 0) setTab((t) => (t === 'profiles' ? 'scan' : t));
  }, []);

  const loadReactions = useCallback(async () => {
    try {
      setReactions(await listReactions());
    } catch (err) {
      console.error('Failed to load reactions', err);
    }
  }, []);

  const refreshAll = useCallback(() => {
    void loadProfiles();
    void loadReactions();
  }, [loadProfiles, loadReactions]);

  useEffect(() => {
    (async () => {
      if (!supabase) {
        setStatus('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to continue.');
        return;
      }
      try {
        const user = await ensureUser();
        setStatus(`Guest user ready: ${user.id}`);
        await Promise.all([loadProfiles(), loadReactions()]);
        setReady(true);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [loadProfiles, loadReactions]);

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

  if (showRouting) {
    return <RoutingPanel onClose={() => setShowRouting(false)} />;
  }

  if (reactionDraft) {
    return (
      <ReactionForm
        profiles={profiles}
        reactions={reactions}
        draft={reactionDraft}
        onCancel={() => setReactionDraft(null)}
        onSaved={refreshAll}
      />
    );
  }

  const flagScan = (scan: ScanRow, profileId: string) => {
    setReactionDraft({
      profileId,
      foodName: scan.product?.name ?? scan.barcode ?? 'Scanned product',
      source: 'scan',
      barcode: scan.barcode,
      labelIngredients: splitLabelIngredients(scan.product?.ingredients ?? null),
    });
  };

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
            reactions={reactions}
            onAdd={() => setEditing('new')}
            onEdit={(p) => setEditing(p)}
            onChanged={refreshAll}
            onLogHomemade={(profileId) =>
              setReactionDraft({ profileId, foodName: '', source: 'homemade' })
            }
          />
        )}
        {ready && tab === 'scan' && (
          <Scan
            profiles={profiles}
            reactions={reactions}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onFlagReaction={setReactionDraft}
          />
        )}
        {ready && tab === 'history' && (
          <History
            profiles={profiles}
            reactions={reactions}
            selectedId={selectedId}
            onFlagScan={flagScan}
          />
        )}
        {ready && tab === 'save' && (
          <div className="card">
            <h2>Save your account</h2>
            <p>Saving your account and scan credits arrive in a later step.</p>
            <div className="inline-row">
              <button type="button" className="secondary" onClick={() => setShowRouting(true)}>
                Routing panel
              </button>
            </div>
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

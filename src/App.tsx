import { useCallback, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { api, ensureUser, supabase } from './lib/supabase';
import { listProfiles, type ProfileRow } from './lib/profiles';
import { listReactions, type ReactionDraft, type ScanRow } from './lib/reactions';
import { splitLabelIngredients, type ReactionRecord } from '../shared/reactions';
import Onboarding from './components/Onboarding';
import Profiles from './components/Profiles';
import Scan from './components/Scan';
import History from './components/History';
import ReactionForm from './components/ReactionForm';
import RoutingPanel from './components/RoutingPanel';
import Account from './components/Account';
import ComingSoon from './components/ComingSoon';
import EventMenus from './components/EventMenus';
import PublicMenu from './components/PublicMenu';
import PublicProduct from './components/PublicProduct';
import Legal from './components/Legal';
import VoiceSetup from './components/voice/VoiceSetup';
import Welcome, { hasSeenWelcome } from './components/Welcome';
import InstallPrompt from './components/InstallPrompt';
import Sparkle from './components/Sparkle';
import { dismissedRecently } from './lib/install';
import { applyUpdate, initSW, onUpdateReady } from './lib/sw';

type Tab = 'scan' | 'history' | 'profiles' | 'save';

/** /m/<slug> serves the public event menu page; anything else is the app. */
const MENU_SLUG = /^\/m\/([a-z0-9]{10})$/.exec(window.location.pathname)?.[1] ?? null;
const SHARED_BARCODE = /^\/p\/(\d{8,14})$/.exec(window.location.pathname)?.[1] ?? null;
const LEGAL_PAGE = window.location.pathname === '/privacy' ? 'privacy' : window.location.pathname === '/terms' ? 'terms' : null;
const SCAN_PARAM = (() => {
  const v = new URLSearchParams(window.location.search).get('scan');
  return v && /^\d{8,14}$/.test(v) ? v : null;
})();

export default function App() {
  const [status, setStatus] = useState('Starting…');
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('profiles');
  const [menuSlug, setMenuSlug] = useState<string | null>(MENU_SLUG);
  const [pendingScan, setPendingScan] = useState<string | null>(SCAN_PARAM);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [reactions, setReactions] = useState<ReactionRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>('everyone');
  const [editing, setEditing] = useState<ProfileRow | 'new' | null>(null);
  const [showVoice, setShowVoice] = useState(false);
  const [onboardKey, setOnboardKey] = useState(0);
  const [reactionDraft, setReactionDraft] = useState<ReactionDraft | null>(null);
  const [showRouting, setShowRouting] = useState(false);
  const [showComingSoon, setShowComingSoon] = useState(false);
  const [showMenus, setShowMenus] = useState(false);
  const [showWelcome, setShowWelcome] = useState(!hasSeenWelcome());
  const [showInstall, setShowInstall] = useState(false);
  const [installSeen, setInstallSeen] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [updateReady, setUpdateReady] = useState(false);
  const [wipeKey, setWipeKey] = useState(0);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'scan', label: 'Scan' },
    { id: 'history', label: 'History' },
    { id: 'profiles', label: 'Profiles' },
    { id: 'save', label: user && !user.is_anonymous ? 'Account' : 'Save' },
  ];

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

  const loadCredits = useCallback(async () => {
    try {
      const res = await api('/api/credits');
      if (res.ok) {
        const body = await res.json();
        setCredits(typeof body.balance === 'number' ? body.balance : null);
      }
    } catch (err) {
      console.error('Failed to load credits', err);
    }
  }, []);

  const refreshAll = useCallback(() => {
    void loadProfiles();
    void loadReactions();
  }, [loadProfiles, loadReactions]);

  useEffect(() => {
    if (SHARED_BARCODE) return;
    (async () => {
      if (!supabase) {
        setStatus('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to continue.');
        return;
      }
      try {
        const current = await ensureUser();
        setUser(current);
        setStatus('Guest user ready');
        await Promise.all([loadProfiles(), loadReactions(), loadCredits()]);
        setReady(true);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    })();

    const sub = supabase?.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (session?.user) void loadCredits();
    });
    return () => sub?.data.subscription.unsubscribe();
  }, [loadProfiles, loadReactions, loadCredits]);

  // Offline banner.
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // Service worker updates: never reload silently.
  useEffect(() => onUpdateReady(setUpdateReady), []);

  // A shared link's "Check it for my family" lands on /?scan=<barcode>: run it once profiles exist.
  useEffect(() => {
    if (ready && pendingScan && profiles.length > 0) setTab('scan');
  }, [ready, pendingScan, profiles.length]);

  // Own install card after the first verdict of a session (mock 8).
  useEffect(() => {
    const onVerdict = () => {
      if (installSeen || dismissedRecently()) return;
      setInstallSeen(true);
      setShowInstall(true);
    };
    window.addEventListener('healthiyo:verdict', onVerdict);
    return () => window.removeEventListener('healthiyo:verdict', onVerdict);
  }, [installSeen]);

  const afterWelcome = () => {
    setShowWelcome(false);
    void loadProfiles();
  };

  if (SHARED_BARCODE) {
    return <PublicProduct barcode={SHARED_BARCODE} />;
  }

  if (LEGAL_PAGE) {
    return <Legal kind={LEGAL_PAGE} />;
  }

  if (showWelcome) {
    return <Welcome onGetStarted={afterWelcome} />;
  }

  if (menuSlug) {
    return (
      <div className="app">
        <main className="content">
          {!ready && (
            <div className="start-loader">
              <img src="/brand/lockup-960.png" alt="Healthiyo" width={240} />
              <Sparkle size={72} label={status} />
            </div>
          )}
          <PublicMenu slug={menuSlug} profiles={profiles} />
        </main>
      </div>
    );
  }

  if (showVoice) {
    return (
      <VoiceSetup
        onDone={() => {
          setShowVoice(false);
          void loadProfiles();
        }}
        onCancel={() => setShowVoice(false)}
        onSwitchToTap={() => {
          setShowVoice(false);
          setOnboardKey((k) => k + 1);
          setEditing('new');
        }}
      />
    );
  }

  if (editing) {
    return (
      <Onboarding
        key={editing === 'new' ? onboardKey : `edit-${editing.id}`}
        initial={editing === 'new' ? null : editing}
        onCancel={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void loadProfiles();
        }}
        onSavedAnother={() => {
          setOnboardKey((k) => k + 1);
          setEditing('new');
          void loadProfiles();
        }}
      />
    );
  }

  if (showRouting) {
    return <RoutingPanel onClose={() => setShowRouting(false)} />;
  }

  if (showComingSoon) {
    return <ComingSoon onClose={() => setShowComingSoon(false)} />;
  }

  if (showMenus) {
    return <EventMenus user={user} onClose={() => setShowMenus(false)} />;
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

  const goBuyCredits = () => setTab('save');

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-logos">
            <img src="/brand/mark-128.png" alt="" width={28} aria-hidden="true" />
            <img src="/brand/wordmark-480.png" alt="Healthiyo" height={20} />
          </span>
          <span className="hint">
            Is this safe for my family? ·{' '}
            <button type="button" className="link-btn inline-link" onClick={() => setShowComingSoon(true)}>
              Coming soon
            </button>
          </span>
        </div>
        <div className="top-right">
          <span className="credits-chip" title="Scan credits">
            {credits === null ? '…' : credits} credits
          </span>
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
        </div>
      </header>

      {offline && (
        <div className="offline-banner" role="status">
          You're offline. Scans need a connection.
        </div>
      )}

      <main className="content">
        {wipeKey > 0 && <div className="tab-wipe" key={wipeKey} aria-hidden="true" />}
        {!ready && (
          <div className="start-loader">
            <img src="/brand/lockup-960.png" alt="Healthiyo" width={240} />
            <Sparkle size={72} label={status} />
          </div>
        )}

        <div className="screen" key={tab}>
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
            onVoiceSetup={() => setShowVoice(true)}
          />
        )}
        {ready && tab === 'scan' && (
          <Scan
            profiles={profiles}
            reactions={reactions}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onFlagReaction={setReactionDraft}
            onCredits={setCredits}
            onBuyCredits={goBuyCredits}
            initialCode={pendingScan}
            onInitialDone={() => setPendingScan(null)}
            onOpenMenu={(slug) => {
              window.history.pushState(null, '', `/m/${slug}`);
              setMenuSlug(slug);
            }}
          />
        )}
        {ready && tab === 'history' && (
          <History
            profiles={profiles}
            reactions={reactions}
            selectedId={selectedId}
            onFlagScan={flagScan}
            onChanged={refreshAll}
            onGoScan={() => setTab('scan')}
          />
        )}
        {ready && tab === 'save' && (
          <Account
            user={user}
            credits={credits}
            onCreditsChanged={() => void loadCredits()}
            onAccountSwitched={() => {
              void loadProfiles();
              void loadReactions();
              void loadCredits();
            }}
            onShowInstall={() => setShowInstall(true)}
            onShowRouting={() => setShowRouting(true)}
            onShowComingSoon={() => setShowComingSoon(true)}
            onShowMenus={() => setShowMenus(true)}
          />
        )}
        </div>

        <footer className="attribution">
          Product data from Open Food Facts and Open Beauty Facts (ODbL). Not medical advice.
        </footer>
      </main>

      <InstallPrompt open={showInstall} onClose={() => setShowInstall(false)} />

      {updateReady && (
        <div className="update-toast" role="status">
          New version ready
          <button type="button" onClick={applyUpdate}>
            Reload
          </button>
        </div>
      )}

      <nav className="tabbar" aria-label="Main">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={tab === t.id ? 'active' : ''}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => {
              if (t.id !== tab) {
                setTab(t.id);
                setWipeKey((k) => k + 1);
              }
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

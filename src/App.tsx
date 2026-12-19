import { useCallback, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { api, ensureUser, supabase } from './lib/supabase';
import { listProfiles, type ProfileRow } from './lib/profiles';
import { listReactions, type ReactionDraft, type ScanRow } from './lib/reactions';
import { splitLabelIngredients, type ReactionRecord } from '../shared/reactions';
import OnboardingOverlay from './components/OnboardingOverlay';
import Profiles from './components/Profiles';
import Scan from './components/Scan';
import History from './components/History';
import ReactionForm from './components/ReactionForm';
import Account from './components/Account';
import ComingSoon from './components/ComingSoon';
import EventMenus from './components/EventMenus';
import PublicMenu from './components/PublicMenu';
import PublicProduct from './components/PublicProduct';
import Legal from './components/Legal';
import VoiceSetup from './components/voice/VoiceSetup';
import { nav } from './lib/nav';
import { TABS, goBuyCreditsTarget, initialTabFor, tabShouldRender, type Tab } from './lib/tabs';
import { recordAuthError } from './lib/authLog';
import { showToast } from './lib/toast';
import { logAppOpenOnce } from './lib/appEvents';
import { isSpeaking } from './lib/speech';
import { useBackLayer } from './lib/useBackLayer';
import Welcome, { hasSeenWelcome } from './components/Welcome';
import InstallPrompt from './components/InstallPrompt';
import Sparkle from './components/Sparkle';
import { dismissedRecently } from './lib/install';
import { applyUpdate, initSW, onUpdateReady } from './lib/sw';
import AuthCallback from './components/AuthCallback';

/** /m/<slug> serves the public event menu page; anything else is the app. */
const MENU_SLUG = /^\/m\/([a-z0-9]{10})$/.exec(window.location.pathname)?.[1] ?? null;
const SHARED_BARCODE = /^\/p\/(\d{8,14})$/.exec(window.location.pathname)?.[1] ?? null;
const LEGAL_PAGE = window.location.pathname === '/privacy' ? 'privacy' : window.location.pathname === '/terms' ? 'terms' : null;
const AUTH_CALLBACK = window.location.pathname === '/auth/callback';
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
  const [sharedBarcode, setSharedBarcode] = useState<string | null>(SHARED_BARCODE);
  const [legalPage, setLegalPage] = useState<string | null>(LEGAL_PAGE);
  const [pendingScan, setPendingScan] = useState<string | null>(SCAN_PARAM);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [reactions, setReactions] = useState<ReactionRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>('everyone');
  const [editing, setEditing] = useState<ProfileRow | 'new' | null>(null);
  const [overlayMode, setOverlayMode] = useState<'tap' | 'voice'>('tap');
  const [onboardKey, setOnboardKey] = useState(0);
  const [reactionDraft, setReactionDraft] = useState<ReactionDraft | null>(null);
  const [showComingSoon, setShowComingSoon] = useState(false);
  const [showMenus, setShowMenus] = useState(false);
  const [showWelcome, setShowWelcome] = useState(() => !hasSeenWelcome() && !MENU_SLUG && !SHARED_BARCODE && !LEGAL_PAGE);
  const [showInstall, setShowInstall] = useState(false);
  const [installSeen, setInstallSeen] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [updateReady, setUpdateReady] = useState(false);
  const [wipeKey, setWipeKey] = useState(0);
  const [authCallback, setAuthCallback] = useState(AUTH_CALLBACK);
  const [accountPrompt, setAccountPrompt] = useState<'signin' | 'save' | null>(null);
  const [presetSelf, setPresetSelf] = useState<string | null>(null);
  const [updateHidden, setUpdateHidden] = useState(() => {
    try {
      return window.sessionStorage.getItem('healthiyo.update.hidden') === '1';
    } catch {
      return false;
    }
  });
  const [updating, setUpdating] = useState(false);
  const [, setBannerTick] = useState(0);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  // Tabs stay mounted once visited so switching never shows a blank page.
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set<Tab>(['profiles']));

  const tabs = TABS;

  const loadProfiles = useCallback(async () => {
    const rows = await listProfiles();
    setProfiles(rows);
    setSelectedId((current) => (current === 'everyone' || rows.some((r) => r.id === current) ? current : 'everyone'));
    if (rows.length > 0) {
      setVisited((v) => (v.has('scan') ? v : new Set(v).add('scan')));
      setTab((t) => (t === 'profiles' ? 'scan' : t));
    }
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
    window.dispatchEvent(new Event('healthiyo:history-refresh'));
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
        // Decide the first tab BEFORE the tabs render, so there is no flash.
        const rows = await listProfiles().catch(() => []);
        setProfiles(rows);
        const startTab = initialTabFor(rows.length);
        setTab(startTab);
        setVisited(new Set<Tab>([startTab]));
        await Promise.all([loadReactions(), loadCredits()]);
        setReady(true);
      } catch (err) {
        recordAuthError(err);
        setStatus(err instanceof Error ? err.message : String(err));
      }
    })();

    const sub = supabase?.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        // Any auth change refreshes everything (no stale "Guest" after sign-in).
        void loadCredits();
        void loadProfiles();
        void loadReactions();
      }
    });
    return () => sub?.data.subscription.unsubscribe();
  }, [loadProfiles, loadReactions, loadCredits]);

  // App bar bottom border appears only once the page is scrolled.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Re-check whether the update banner may show (camera, reading aloud, open sheet).
  useEffect(() => {
    if (!updateReady || updateHidden) return;
    const t = window.setInterval(() => setBannerTick((n) => n + 1), 800);
    return () => window.clearInterval(t);
  }, [updateReady, updateHidden]);

  logAppOpenOnce();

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
    if (ready && pendingScan && profiles.length > 0) switchTab('scan');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pendingScan, profiles.length]);

  // Deep links opened directly: the back arrow goes to the Scan home, not out of the app.
  useEffect(() => {
    if (!MENU_SLUG && !SHARED_BARCODE && !LEGAL_PAGE) return;
    nav.ensureBackUnderDeepLink('deep-link', () => {
      setMenuSlug(null);
      setSharedBarcode(null);
      setLegalPage(null);
      window.history.replaceState({ healthiyoLayer: 'scan-home' }, '', '/');
      switchTab('scan');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The current tab is always marked visited, so a reload straight onto Scan renders it.
  useEffect(() => {
    setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab)));
  }, [tab]);

  // Event menu opened in-app (QR scan or Event menus): back closes it to wherever it came from.
  const closeMenuLayer = useBackLayer({
    id: 'event-menu',
    kind: 'screen',
    active: !!menuSlug && !MENU_SLUG,
    onClose: () => setMenuSlug(null),
  });

  // Tabs other than Scan sit on the stack: Back (and the Scan tab) returns to Scan home.
  const closeTabLayer = useBackLayer({
    id: 'tab',
    kind: 'screen',
    active: ready && tab !== 'scan',
    onClose: () => setTab('scan'),
  });

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setVisited((v) => (v.has(next) ? v : new Set(v).add(next)));
    if (tab !== 'scan' && next === 'scan') {
      closeTabLayer();
      return;
    }
    setTab(next);
    setWipeKey((k) => k + 1);
  };

  const openOnboarding = (mode: 'tap' | 'voice' = 'tap') => {
    setOnboardKey((k) => k + 1);
    setOverlayMode(mode);
    setEditing('new');
  };

  /** After sign-in / sign-out: drop in-memory data first so nothing stale shows, then reload. */
  const onAccountSwitched = () => {
    setProfiles([]);
    setReactions([]);
    setCredits(null);
    setSelectedId('everyone');
    setVisited(new Set<Tab>(['account']));
    void loadProfiles();
    void loadReactions();
    void loadCredits();
    window.dispatchEvent(new Event('healthiyo:history-refresh'));
  };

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
    if (profiles.length === 0) {
      showToast('Add your family first, it takes a minute');
      openOnboarding('tap');
    }
    void loadProfiles();
  };

  if (authCallback) {
    return (
      <AuthCallback
        onDone={({ email, error }) => {
          window.history.replaceState({ healthiyoLayer: 'scan-home' }, '', '/');
          setAuthCallback(false);
          showToast(error ?? (email ? `Signed in as ${email}` : 'Signed in'), error ? 'error' : 'status');
          switchTab('account');
          void loadCredits();
          void loadProfiles();
          void loadReactions();
        }}
      />
    );
  }

  if (sharedBarcode) {
    return <PublicProduct barcode={sharedBarcode} onBack={() => nav.requestClose('deep-link')} />;
  }

  if (legalPage) {
    return <Legal kind={legalPage as 'privacy' | 'terms'} onBack={() => nav.requestClose('deep-link')} />;
  }

  if (showWelcome) {
    return (
      <Welcome
        onGetStarted={afterWelcome}
        onSignIn={() => {
          setShowWelcome(false);
          setAccountPrompt('signin');
          switchTab('account');
          void loadProfiles();
        }}
      />
    );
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
          <PublicMenu slug={menuSlug} profiles={profiles} onBack={MENU_SLUG ? () => nav.requestClose('deep-link') : closeMenuLayer} />
        </main>
      </div>
    );
  }

  if (showComingSoon) {
    return (
      <ComingSoon
        onClose={() => setShowComingSoon(false)}
        onOpenMenu={(slug) => {
          setShowComingSoon(false);
          setMenuSlug(slug);
        }}
      />
    );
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

  const goBuyCredits = () => switchTab(goBuyCreditsTarget());

  // Never show the update banner over the camera, a verdict being read aloud, or an open sheet.
  const bannerSuppressed = () =>
    isSpeaking() || (typeof document !== 'undefined' && Boolean(document.querySelector('.vf-wrap, .sheet-backdrop, .install-backdrop')));

  const viewingProfile = profiles.find((p) => p.id === selectedId);
  const viewingLabel = viewingProfile?.label ?? 'Everyone';
  const viewingInitial = viewingProfile ? viewingProfile.label.slice(0, 1).toUpperCase() : '';

  const tabIcon = (id: Tab) => {
    const common = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
    if (id === 'scan') {
      return (
        <svg {...common}>
          <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 9v6M10 9v6M13 9v6M17 9v6" />
        </svg>
      );
    }
    if (id === 'history') {
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      );
    }
    if (id === 'profiles') {
      return (
        <svg {...common}>
          <circle cx="9" cy="9" r="3.2" />
          <path d="M3.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5" />
          <circle cx="17" cy="8" r="2.4" />
          <path d="M16 13.6c2.4 0 4 1.3 4.6 3.9" />
        </svg>
      );
    }
    return (
      <svg {...common}>
        <circle cx="12" cy="8.5" r="3.5" />
        <path d="M5 20c1-3.6 3.8-5.5 7-5.5s6 1.9 7 5.5" />
      </svg>
    );
  };

  return (
    <div className="app">
      <header className={`topbar${scrolled ? ' scrolled' : ''}`}>
        <div className="brand">
          <span className="brand-logos">
            <img src="/brand/mark-128.png" alt="" width={32} height={32} aria-hidden="true" />
            <img src="/brand/wordmark-480.png" alt="Healthiyo" width={126} height={20} />
          </span>
        </div>
        <div className="top-right">
          <span className="credits-chip" title="Scan credits" aria-label={credits === null ? 'Loading scan credits' : `${credits} scan credits`}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v10M9 9.5h4.5a2 2 0 0 1 0 4H10a2 2 0 0 0 0 4H15" />
            </svg>
            {credits === null ? <span className="skeleton skeleton-chip" aria-hidden="true" /> : <span className="credits-num">{credits}</span>}
          </span>
          <label className="switcher person-pill">
            <span className="sr-only">Viewing for</span>
            <span className="pill-avatar" aria-hidden="true">
              {viewingInitial ? viewingInitial : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="9" cy="9" r="3.2" />
                  <path d="M3.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5" />
                  <circle cx="17" cy="8" r="2.4" />
                  <path d="M16 13.6c2.4 0 4 1.3 4.6 3.9" />
                </svg>
              )}
            </span>
            <select
              value={selectedId}
              aria-label={`Viewing for ${viewingLabel}`}
              onChange={(e) => setSelectedId(e.target.value)}
            >
              <option value="everyone">Everyone</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <svg className="pill-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </label>
        </div>
      </header>

      {updateReady && !updateHidden && !bannerSuppressed() && (
        <div className="update-banner" role="status">
          <button
            type="button"
            className="scan-primary update-banner-btn"
            disabled={updating}
            onClick={() => {
              setUpdating(true);
              void applyUpdate();
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 11a8 8 0 0 0-14.3-4.3L4 8" />
              <path d="M4 4v4h4" />
              <path d="M4 13a8 8 0 0 0 14.3 4.3L20 16" />
              <path d="M20 20v-4h-4" />
            </svg>
            {updating ? 'Reloading…' : 'Reload'}
          </button>
          <p className="update-banner-text">New version ready</p>
          <button
            type="button"
            className="update-banner-close"
            aria-label="Close update banner"
            onClick={() => {
              try {
                window.sessionStorage.setItem('healthiyo.update.hidden', '1');
              } catch {
                // storage unavailable
              }
              setUpdateHidden(true);
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      )}

      {offline && (
        <div className="offline-banner" role="status">
          You're offline. Scans need a connection.
        </div>
      )}

      <main className="content">
        {wipeKey > 0 && <div className="tab-wipe" key={wipeKey} aria-hidden="true" />}
        {!ready && (
          <>
            <div className="start-loader">
              <img src="/brand/lockup-960.png" alt="Healthiyo" width={240} />
              <Sparkle size={72} label="" />
            </div>
            <div className="card" aria-hidden="true">
              <span className="skeleton skeleton-row" />
              <span className="skeleton skeleton-row" />
              <span className="skeleton skeleton-row" />
            </div>
          </>
        )}

        {ready && tabShouldRender(visited, tab, 'profiles') && (
          <div className={`screen${tab === 'profiles' ? ' active' : ''}`} hidden={tab !== 'profiles'}>
            <Profiles
              profiles={profiles}
              reactions={reactions}
              onAdd={() => setEditing('new')}
              onEdit={(p) => setEditing(p)}
              onChanged={refreshAll}
              onLogHomemade={(profileId) => setReactionDraft({ profileId, foodName: '', source: 'homemade' })}
              onVoiceSetup={() => openOnboarding('voice')}
              onDeleted={(id) => {
                if (selectedId === id) setSelectedId('everyone');
              }}
              highlightId={highlightId}
            />
          </div>
        )}
        {ready && tabShouldRender(visited, tab, 'scan') && (
          <div className={`screen${tab === 'scan' ? ' active' : ''}`} hidden={tab !== 'scan'}>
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
              onOpenMenu={(slug) => setMenuSlug(slug)}
              active={tab === 'scan'}
              onNoProfiles={() => {
                showToast('Add your family first, it takes a minute');
                openOnboarding('tap');
              }}
            />
          </div>
        )}
        {ready && tabShouldRender(visited, tab, 'history') && (
          <div className={`screen${tab === 'history' ? ' active' : ''}`} hidden={tab !== 'history'}>
            <History
              profiles={profiles}
              reactions={reactions}
              selectedId={selectedId}
              onFlagScan={flagScan}
              onChanged={refreshAll}
              onGoScan={() => switchTab('scan')}
            />
          </div>
        )}
        {ready && tabShouldRender(visited, tab, 'account') && (
          <div className={`screen${tab === 'account' ? ' active' : ''}`} hidden={tab !== 'account'}>
            <Account
              user={user}
              credits={credits}
              profilesCount={profiles.length}
              onCreditsChanged={() => void loadCredits()}
              onAccountSwitched={onAccountSwitched}
              onGoProfiles={() => switchTab('profiles')}
              onVoiceSetup={() => openOnboarding('voice')}
              onHistoryCleared={() => {
                refreshAll();
              }}
              onShowInstall={() => setShowInstall(true)}
              onShowComingSoon={() => setShowComingSoon(true)}
              onShowMenus={() => setShowMenus(true)}
              selfProfile={profiles.find((p) => p.is_self) ?? null}
              onEditSelf={(p) => {
                setTab('profiles');
                setOnboardKey((k) => k + 1);
                setOverlayMode('tap');
                setEditing(p);
              }}
              onAddSelf={(firstName) => {
                // Nothing is saved until "Save profile": just open the form prefilled.
                setPresetSelf(firstName);
                setOnboardKey((k) => k + 1);
                setEditing('new');
              }}
              initialSheet={accountPrompt}
              onInitialSheetUsed={() => setAccountPrompt(null)}
            />
          </div>
        )}

        {tab === 'scan' && (
          <>
            <footer className="attribution">
              Product data from Open Food Facts and Open Beauty Facts (ODbL). Not medical advice.
            </footer>
            <button type="button" className="scan-comingsoon-row" onClick={() => setShowComingSoon(true)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
                <path d="M18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z" />
              </svg>
              Coming soon
            </button>
          </>
        )}
      </main>

      <InstallPrompt open={showInstall} onClose={() => setShowInstall(false)} />



      <nav className="tabbar" aria-label="Main">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={tab === t.id ? 'active' : ''}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => switchTab(t.id)}
          >
            <span className="tab-icon-wrap">
              {tab === t.id && <span className="tab-active-dot" aria-hidden="true" />}
              {tabIcon(t.id)}
            </span>
            <span className="tab-label">{t.label}</span>
          </button>
        ))}
      </nav>

      {editing !== null && (
        <OnboardingOverlay
          startMode={overlayMode}
          initial={editing === 'new' ? null : editing}
          presetSelfName={editing === 'new' ? (presetSelf ?? undefined) : undefined}
          selfProfile={profiles.find((p) => p.is_self) ?? null}
          user={user}
          onSavedTap={({ id, label }) => {
            setEditing(null);
            setPresetSelf(null);
            switchTab('profiles');
            showToast(`${label} saved`);
            if (id) {
              setHighlightId(id);
              window.setTimeout(() => setHighlightId(null), 1000);
            }
            void loadProfiles();
          }}
          onSavedAnother={() => {
            setOnboardKey((k) => k + 1);
            setPresetSelf(null);
            setEditing('new');
            void loadProfiles();
          }}
          onDeleted={(id) => {
            if (selectedId === id) setSelectedId('everyone');
          }}
          onCancelTap={() => {
            setEditing(null);
            setPresetSelf(null);
          }}
          onDoneVoice={(persons) => {
            setEditing(null);
            setPresetSelf(null);
            switchTab('profiles');
            showToast(`${persons.length} ${persons.length === 1 ? 'person' : 'people'} saved`);
            void loadProfiles();
          }}
          onCancelVoice={() => {
            setEditing(null);
            setPresetSelf(null);
          }}
        />
      )}
    </div>
  );
}

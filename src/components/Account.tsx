// Account tab, laid out as a settings screen: grouped rows, sub-screens with
// back arrows, sheets for save / sign-in / sign-out / buy / clear history.
// Sign-in, delete, export and payment logic are unchanged.

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { PACKS, creditReasonWords } from '../../shared/credits';
import { AGE_BAND_LABELS, SEX_LABELS } from '../../shared/profile';
import type { ProfileRow } from '../lib/profiles';
import { authErrorLine, isIdentityTakenError, maskEmail, sanitizeOtpCode } from '../../shared/auth';
import { clearHistoryApi } from '../lib/reactions';
import { listMenus } from '../lib/menus';
import { deleteAccountApi, downloadExport, downloadExportPdf, sharePdfFile } from '../lib/account';
import { captchaEnabled, getCaptchaToken } from '../lib/captcha';
import { lastAuthError, lastErrorMentionsCaptcha, recordAuthError } from '../lib/authLog';
import { signOutFlowFor } from '../lib/accountUi';
import { isStandalone } from '../lib/install';
import { useBackLayer } from '../lib/useBackLayer';
import { getPreferredVoiceName, isMuted, listEnglishVoices, setMuted, setPreferredVoiceName, speakSample } from '../lib/speech';
import { showToast } from '../lib/toast';
import { logEvent } from '../lib/appEvents';
import BackButton from './BackButton';
import PageHeader from './ui/PageHeader';
import Sheet from './Sheet';
import { api, ensureUser, supabase } from '../lib/supabase';

/** Injected in tests; the app uses the real Supabase client and helpers. */
export interface AccountServices {
  supabase: typeof supabase;
  ensureUser: typeof ensureUser;
  api: typeof api;
  clearHistory: typeof clearHistoryApi;
  listMenus: typeof listMenus;
}

const defaultServices: AccountServices = {
  supabase,
  ensureUser,
  api,
  clearHistory: clearHistoryApi,
  listMenus,
};

interface Props {
  user: User | null;
  credits: number | null;
  profilesCount: number;
  onCreditsChanged: () => void;
  onAccountSwitched: () => void;
  onGoProfiles: () => void;
  onVoiceSetup: () => void;
  onHistoryCleared: () => void;
  onShowInstall: () => void;
  onShowComingSoon: () => void;
  onShowMenus: () => void;
  /** The profile marked "This is me", if any. */
  selfProfile?: ProfileRow | null;
  onEditSelf?: (profile: ProfileRow) => void;
  onAddSelf?: (firstName: string) => void;
  /** Opened from elsewhere (e.g. Welcome "I already have an account"). */
  initialSheet?: 'signin' | 'save' | null;
  onInitialSheetUsed?: () => void;
  services?: AccountServices;
}

type View =
  | null
  | 'credit-history'
  | 'voice'
  | 'verdicts'
  | 'sources'
  | 'diagnostics'
  | 'save'
  | 'signin'
  | 'signout'
  | 'code'
  | 'buy'
  | 'download'
  | 'clear-history'
  | 'details';

const SHEETS = new Set<View>(['save', 'signin', 'signout', 'code', 'buy', 'download', 'clear-history', 'details']);

// Safe outside Vite (node tests have no import.meta.env / build defines).
const ENV = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {}) as Record<string, string | undefined>;
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const GIT_SHA = typeof __GIT_SHA__ === 'string' ? __GIT_SHA__ : 'dev';

function loadRazorpay(): Promise<void> {
  return new Promise((resolve, reject) => {
    if ((window as unknown as { Razorpay?: unknown }).Razorpay) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load the payment checkout'));
    document.body.appendChild(script);
  });
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <span className="settings-icon" aria-hidden="true">
      {children}
    </span>
  );
}

function Chevron() {
  return (
    <svg className="settings-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

interface RowProps {
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  value?: string;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
  danger?: boolean;
}

function Row({ icon, title, subtitle, value, onClick, href, disabled, danger }: RowProps) {
  const body = (
    <>
      {icon && <Icon>{icon}</Icon>}
      <span className="settings-row-text">
        <span className={`settings-row-title${danger ? ' settings-row-danger' : ''}`}>{title}</span>
        {subtitle && <span className="settings-row-sub">{subtitle}</span>}
      </span>
      {value && <span className="settings-row-value">{value}</span>}
      {onClick && !disabled && <Chevron />}
    </>
  );
  if (href && !disabled) {
    return (
      <a className="settings-row" href={href}>
        {body}
      </a>
    );
  }
  return (
    <button type="button" className="settings-row" onClick={onClick} disabled={disabled}>
      {body}
    </button>
  );
}

function SwitchRow({ icon, title, subtitle, checked, onChange }: { icon?: ReactNode; title: string; subtitle?: string; checked: boolean; onChange: () => void }) {
  return (
    <div className="settings-row settings-row-static">
      {icon && <Icon>{icon}</Icon>}
      <span className="settings-row-text">
        <span className="settings-row-title">{title}</span>
        {subtitle && <span className="settings-row-sub">{subtitle}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-label={title} className={`switch${checked ? ' on' : ''}`} onClick={onChange}>
        <span className="switch-knob" />
      </button>
    </div>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="settings-group">
      {title && <p className="settings-group-title">{title}</p>}
      <div className="settings-card">{children}</div>
    </div>
  );
}

// --- Sub-screens -----------------------------------------------------------

function DiagnosticsScreen({ user }: { user: User | null }) {
  const [anonEnabled, setAnonEnabled] = useState<string>('checking…');
  const supabaseUrl = ENV.VITE_SUPABASE_URL ?? '';
  const key = ENV.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';

  useEffect(() => {
    if (!supabaseUrl) {
      setAnonEnabled('Supabase URL missing');
      return;
    }
    let cancelled = false;
    fetch(`${supabaseUrl}/auth/v1/settings`, { headers: key ? { apikey: key } : {} })
      .then((r) => r.json())
      .then((s: { external?: { anonymous_users?: boolean } }) => {
        if (!cancelled) setAnonEnabled(s?.external?.anonymous_users ? 'enabled' : 'disabled');
      })
      .catch(() => {
        if (!cancelled) setAnonEnabled('unreachable');
      });
    return () => {
      cancelled = true;
    };
  }, [supabaseUrl, key]);

  const lastErr = lastAuthError();
  const providers = (user?.identities ?? []).map((i) => i.provider).join(', ') || 'none';
  let host = '(not set)';
  try {
    host = new URL(supabaseUrl).host;
  } catch {
    // keep placeholder
  }
  const rows: [string, string][] = [
    ['Supabase host', host],
    ['Anonymous sign-in', anonEnabled],
    ['Session is anonymous', user ? String(user.is_anonymous === true) : 'no session'],
    ['Linked providers', providers],
    ['Turnstile key configured', captchaEnabled() ? 'yes' : 'no'],
    ['Running standalone', isStandalone() ? 'yes' : 'no'],
    ['App version', `${APP_VERSION} (${GIT_SHA})`],
    ['Last auth error', lastErr ? `${lastErr.code || '(no code)'} — ${lastErr.message} — ${new Date(lastErr.at).toLocaleString('en-GB')}` : 'none'],
  ];
  return (
    <div className="settings-sub">
      <h1 className="settings-sub-title">Diagnostics</h1>
      {lastErrorMentionsCaptcha(lastErr) && !captchaEnabled() && (
        <p className="error" role="alert">CAPTCHA is on in Supabase but the app has no Turnstile key.</p>
      )}
      <div className="settings-card">
        {rows.map(([label, value]) => (
          <div key={label} className="settings-row settings-row-static">
            <span className="settings-row-text">
              <span className="settings-row-title">{label}</span>
            </span>
            <span className="settings-row-value">{value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface LedgerRow {
  id: number;
  delta: number;
  reason: string;
  ref: string;
  created_at: string;
}

function CreditHistoryScreen() {
  const [rows, setRows] = useState<LedgerRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supabase) {
      setError('Could not load your credit history.');
      return;
    }
    supabase
      .from('credit_ledger')
      .select('id, delta, reason, ref, created_at')
      .order('created_at', { ascending: false })
      .limit(200)
      .then(({ data, error: err }) => {
        if (err) setError('Could not load your credit history.');
        else setRows((data ?? []) as LedgerRow[]);
      });
  }, []);

  return (
    <div className="settings-sub">
      <h1 className="settings-sub-title">Credit history</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {rows === null && !error && <p className="hint">Loading…</p>}
      {rows && rows.length === 0 && <p className="hint">No credit activity yet.</p>}
      {rows && rows.length > 0 && (
        <div className="settings-card">
          {rows.map((r) => (
            <div key={r.id} className="settings-row settings-row-static">
              <span className="settings-row-text">
                <span className="settings-row-title">{creditReasonWords(r.reason)}</span>
                <span className="settings-row-sub">{new Date(r.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
              </span>
              <span className={`settings-row-value settings-delta${r.delta > 0 ? ' positive' : ''}`}>
                {r.delta > 0 ? '+' : ''}
                {r.delta}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function VoiceScreen() {
  const [voices, setVoices] = useState<{ name: string; lang: string }[]>(() => listEnglishVoices());
  const [selected, setSelected] = useState<string | null>(() => getPreferredVoiceName());

  useEffect(() => {
    const s = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
    if (!s) return;
    const refresh = () => setVoices(listEnglishVoices());
    refresh();
    s.addEventListener?.('voiceschanged', refresh);
    return () => s.removeEventListener?.('voiceschanged', refresh);
  }, []);

  const langLabel = (lang: string) => (lang.toLowerCase() === 'en-gb' ? 'English (UK)' : lang.toLowerCase() === 'en-us' ? 'English (US)' : 'English (India)');

  return (
    <div className="settings-sub">
      <h1 className="settings-sub-title">Voice</h1>
      <p className="hint">Pick the English voice that reads verdicts aloud.</p>
      {voices.length === 0 && <p className="hint">No English voices were found on this device.</p>}
      {voices.length > 0 && (
        <div className="settings-card">
          {voices.map((v) => (
            <div key={v.name} className="settings-row settings-row-static">
              <button
                type="button"
                className="settings-row-main"
                aria-pressed={selected === v.name}
                onClick={() => {
                  setSelected(v.name);
                  setPreferredVoiceName(v.name);
                }}
              >
                <span className="settings-row-text">
                  <span className="settings-row-title">{v.name}</span>
                  <span className="settings-row-sub">{langLabel(v.lang)}</span>
                </span>
                {selected === v.name && <span className="settings-check" aria-hidden="true">✓</span>}
              </button>
              <button type="button" className="link-btn" onClick={() => speakSample('Hello, this is how I will read your verdicts.', v.name)}>
                Play sample
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function VerdictsScreen() {
  return (
    <div className="settings-sub">
      <h1 className="settings-sub-title">How verdicts work</h1>
      <div className="card">
        <p>
          <strong className="status-red">Red</strong> — a declared allergen or an allergen word in the ingredients, a confirmed trigger, a diet clash, a pregnancy or child rule, or a nutrient above the red line for this person.
        </p>
        <p>
          <strong className="status-amber">Amber</strong> — a may-contain line, a suspected trigger, two or more smaller findings, or one nutrient the profile cares about above the amber line.
        </p>
        <p>
          <strong className="status-green">Green</strong> — nothing above was found for this person. Green is never shown when the allergen panel can't be verified.
        </p>
        <p className="hint">
          Kitchens share surfaces and oil, so cross-contact is always possible. Healthiyo is not medical advice — read the pack and ask a doctor.
        </p>
      </div>
    </div>
  );
}

function SourcesScreen() {
  return (
    <div className="settings-sub">
      <h1 className="settings-sub-title">Data sources</h1>
      <div className="card">
        <p>Product data comes from Open Food Facts and Open Beauty Facts, available under the Open Database License (ODbL).</p>
        <p className="hint">
          <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">
            opendatacommons.org/licenses/odbl/1-0
          </a>
        </p>
        <p className="hint">Verdicts are computed on this device or our server by fixed rules; models never decide a verdict.</p>
      </div>
    </div>
  );
}

// --- Main component ----------------------------------------------------------

export default function Account({
  user,
  credits,
  profilesCount,
  onCreditsChanged,
  onAccountSwitched,
  onGoProfiles,
  onVoiceSetup,
  onHistoryCleared,
  onShowInstall,
  onShowComingSoon,
  onShowMenus,
  selfProfile,
  onEditSelf,
  onAddSelf,
  initialSheet,
  onInitialSheetUsed,
  services,
}: Props) {
  const svc = services ?? defaultServices;
  // Local shadows so the existing body uses the injected services (real ones in the app).
  const supabase = svc.supabase;
  const ensureUser = svc.ensureUser;
  const clearHistoryApi = svc.clearHistory;
  const listMenus = svc.listMenus;
  const [email, setEmail] = useState('');
  const [signInEmail, setSignInEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingCode, setPendingCode] = useState<{ email: string; type: 'email_change' | 'email'; mode: 'save' | 'signin' } | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [signInSuggested, setSignInSuggested] = useState(false);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const meta = (user?.user_metadata ?? {}) as { display_name?: string; full_name?: string };
  const displayName = (meta.display_name ?? '').trim();
  const prefillName = displayName || (meta.full_name ?? '').trim();
  const [detailsName, setDetailsName] = useState(prefillName);
  const [emailShown, setEmailShown] = useState(false);
  const [nameBusy, setNameBusy] = useState(false);
  const [guestError, setGuestError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteWord, setDeleteWord] = useState('');
  const [view, setView] = useState<View>(null);
  const [menusCount, setMenusCount] = useState<number | null>(null);
  const [speakOn, setSpeakOn] = useState(() => !isMuted());
  const [voiceLabel, setVoiceLabel] = useState<string>(() => getPreferredVoiceName() ?? 'System English');
  const [installed] = useState(() => isStandalone());

  const anonymous = user?.is_anonymous === true;
  const emailAddr = user?.email ?? '';

  const closeView = useCallback(() => setView(null), []);
  const closeDelete = useCallback(() => {
    setConfirmDelete(false);
    setDeleteWord('');
    setError('');
  }, []);

  // ONE layer for all Account sheets and ONE for all sub-screens: changing the
  // view inside an open sheet only swaps its content — never pushes or pops history.
  const isSheet = view !== null && SHEETS.has(view);
  const closeSheet = useBackLayer({ id: 'account-sheet', kind: 'sheet', active: isSheet, onClose: closeView });
  const closeScreen = useBackLayer({ id: 'account-screen', kind: 'screen', active: view !== null && !isSheet, onClose: closeView });
  const closeActive = isSheet ? closeSheet : view !== null ? closeScreen : closeView;
  const closeConfirmDelete = useBackLayer({ id: 'delete-account', kind: 'dialog', active: confirmDelete, onClose: closeDelete });

  // Resend countdown for the code screen.
  useEffect(() => {
    if (view !== 'code' || resendIn <= 0) return;
    const t = window.setTimeout(() => setResendIn((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [view, resendIn]);

  // Opened from another screen (Welcome "I already have an account").
  useEffect(() => {
    if (initialSheet) {
      setView(initialSheet);
      onInitialSheetUsed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSheet]);

  // Event menus count for saved accounts.
  useEffect(() => {
    if (anonymous) {
      setMenusCount(null);
      return;
    }
    listMenus()
      .then((menus) => setMenusCount(menus.length))
      .catch(() => setMenusCount(null));
  }, [anonymous]);

  const reportAuthError = (where: string, err: unknown) => {
    recordAuthError(err);
    console.warn(`${where} failed`, (err as { code?: string } | null)?.code ?? err);
    setMessage('');
    setError(authErrorLine(err));
  };

  const openCode = (target: { email: string; type: 'email_change' | 'email'; mode: 'save' | 'signin' }) => {
    setPendingCode(target);
    setCodeInput('');
    setResendIn(60);
    setError('');
    setMessage(`Code sent to ${maskEmail(target.email)}`);
    setView('code');
  };

  const sendMagicLink = async () => {
    if (!supabase) return;
    setError('');
    setMessage('');
    setSignInSuggested(false);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    setMessage('Sending code...');
    try {
      const { error: err } = await supabase.auth.updateUser({ email: email.trim() });
      if (err) throw err;
      openCode({ email: email.trim(), type: 'email_change', mode: 'save' });
    } catch (err) {
      setSignInSuggested(isIdentityTakenError(err));
      reportAuthError('save account', err);
    } finally {
      setBusy(false);
    }
  };

  const linkGoogle = async () => {
    if (!supabase) return;
    setError('');
    setMessage('Opening Google...');
    setSignInSuggested(false);
    try {
      // skipBrowserRedirect + location.assign keeps Google inside the installed app's window.
      const { data, error: err } = await supabase.auth.linkIdentity({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/auth/callback`, skipBrowserRedirect: true },
      });
      if (err) throw err;
      if (data?.url) window.location.assign(data.url);
      else throw new Error('Google sign-in did not return a URL.');
    } catch (err) {
      setSignInSuggested(isIdentityTakenError(err));
      reportAuthError('link google', err);
    }
  };

  const sendSignInLink = async () => {
    if (!supabase) return;
    setError('');
    setMessage('');
    if (!/^\S+@\S+\.\S+$/.test(signInEmail.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    setMessage('Sending code...');
    try {
      const captchaToken = await getCaptchaToken();
      const { error: err } = await supabase.auth.signInWithOtp({
        email: signInEmail.trim(),
        options: { shouldCreateUser: false, ...(captchaToken ? { captchaToken } : {}) },
      });
      if (err) throw err;
      openCode({ email: signInEmail.trim(), type: 'email', mode: 'signin' });
    } catch (err) {
      reportAuthError('sign in', err);
    } finally {
      setBusy(false);
    }
  };

  const signInGoogle = async () => {
    if (!supabase) return;
    setError('');
    setMessage('Opening Google...');
    try {
      const { data, error: err } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/auth/callback`, skipBrowserRedirect: true },
      });
      if (err) throw err;
      if (data?.url) window.location.assign(data.url);
      else throw new Error('Google sign-in did not return a URL.');
    } catch (err) {
      reportAuthError('sign in google', err);
    }
  };

  const verifyCode = async () => {
    if (!supabase || !pendingCode) return;
    const token = sanitizeOtpCode(codeInput);
    if (token.length !== 6) {
      setError('Enter the 6-digit code from your email.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('Verifying...');
    try {
      const { error: err } = await supabase.auth.verifyOtp({ email: pendingCode.email, token, type: pendingCode.type });
      if (err) throw err;
      const mode = pendingCode.mode;
      const addr = pendingCode.email;
      setPendingCode(null);
      setCodeInput('');
      setView(null);
      void logEvent('account_saved');
      showToast(mode === 'save' ? 'Account saved' : `Signed in as ${maskEmail(addr)}`);
      onAccountSwitched();
    } catch (err) {
      reportAuthError('verify code', err);
    } finally {
      setBusy(false);
    }
  };

  const resendCode = async () => {
    if (!supabase || !pendingCode) return;
    setBusy(true);
    setError('');
    setMessage('Sending code...');
    try {
      if (pendingCode.mode === 'save') {
        const { error: err } = await supabase.auth.updateUser({ email: pendingCode.email });
        if (err) throw err;
      } else {
        const captchaToken = await getCaptchaToken();
        const { error: err } = await supabase.auth.signInWithOtp({
          email: pendingCode.email,
          options: { shouldCreateUser: false, ...(captchaToken ? { captchaToken } : {}) },
        });
        if (err) throw err;
      }
      setResendIn(60);
      setMessage(`Code sent to ${maskEmail(pendingCode.email)}`);
    } catch (err) {
      reportAuthError('resend code', err);
    } finally {
      setBusy(false);
    }
  };

  const startGuestAfterSignOut = async () => {
    try {
      await ensureUser();
      setGuestError(null);
      closeView();
      showToast("Signed out. You're now a guest");
      onAccountSwitched();
    } catch (err) {
      recordAuthError(err);
      setMessage('');
      setGuestError(err instanceof Error ? err.message : String(err));
    }
  };

  const signOut = async () => {
    if (!supabase) return;
    setError('');
    setMessage('Signing out...');
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.signOut({ scope: 'local' });
      if (err) throw err;
      // Clear this session's drafts and flags so the next guest starts clean.
      try {
        window.sessionStorage.clear();
      } catch {
        // storage unavailable
      }
      setPendingCode(null);
      setCodeInput('');
      await startGuestAfterSignOut();
    } catch (err) {
      reportAuthError('sign out', err);
    } finally {
      setBusy(false);
    }
  };

  const retryGuest = async () => {
    setBusy(true);
    try {
      await startGuestAfterSignOut();
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = async () => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      setMessage('Preparing your PDF...');
      const file = await downloadExportPdf();
      setPdfFile(file);
      setMessage('Download started — check your notifications.');
    } catch (err) {
      setMessage('');
      setError(err instanceof Error && err.message ? err.message : "Couldn't build your PDF. Try again or download the JSON file.");
    } finally {
      setBusy(false);
    }
  };

  const sharePdf = async () => {
    if (!pdfFile) return;
    try {
      await sharePdfFile(pdfFile);
    } catch {
      // share cancelled or unsupported
    }
  };

  const exportData = async () => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await downloadExport();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const clearHistory = async () => {
    setError('');
    setBusy(true);
    try {
      await clearHistoryApi();
      onHistoryCleared();
      closeView();
      showToast('History cleared');
    } catch {
      setError('Could not clear your history.');
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteAccount = async () => {
    if (!supabase || deleteWord !== 'DELETE') return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await deleteAccountApi();
      await supabase.auth.signOut();
      await ensureUser();
      setConfirmDelete(false);
      setDeleteWord('');
      showToast('Account deleted');
      onAccountSwitched();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const buy = async (packId: string) => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await api('/api/checkout/order', { method: 'POST', body: JSON.stringify({ packId }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'Could not start payment');
      await loadRazorpay();
      const RazorpayCtor = (window as unknown as { Razorpay: new (opts: unknown) => { open: () => void } }).Razorpay;
      const checkout = new RazorpayCtor({
        key: body.keyId,
        amount: body.amount,
        currency: body.currency,
        order_id: body.orderId,
        name: 'Healthiyo',
        description: `${body.pack.credits} scan credits`,
        handler: async (response: unknown) => {
          try {
            const verify = await api('/api/checkout/verify', { method: 'POST', body: JSON.stringify(response) });
            const verified = await verify.json().catch(() => ({}));
            if (!verify.ok) throw new Error(verified.error ?? 'Payment verification failed');
            setMessage(`Payment received — ${body.pack.credits} credits added. Balance: ${verified.balance}`);
            onCreditsChanged();
            closeView();
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          }
        },
        modal: { ondismiss: () => setMessage('Payment cancelled.') },
      });
      checkout.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleSpeak = () => {
    const next = !speakOn;
    setSpeakOn(next);
    setMuted(!next);
  };

  const saveName = async () => {
    if (!supabase) return;
    const trimmed = detailsName.trim().slice(0, 60);
    if (trimmed.length < 1) {
      setError('Enter a name (1 to 60 characters).');
      return;
    }
    setNameBusy(true);
    setError('');
    setMessage('');
    try {
      const { error: err } = await supabase.auth.updateUser({ data: { display_name: trimmed } });
      if (err) throw err;
      showToast('Name saved');
    } catch (err) {
      reportAuthError('save name', err);
    } finally {
      setNameBusy(false);
    }
  };

  const openVoice = () => {
    setVoiceLabel(getPreferredVoiceName() ?? 'System English');
    setView('voice');
  };

  const provider = (user?.app_metadata as { provider?: string; role?: string } | undefined)?.provider;
  const showDiagnostics =
    new URLSearchParams(window.location.search).get('debug') === '1' ||
    (user?.app_metadata as { role?: string } | undefined)?.role === 'admin';
  const signedInWithGoogle = provider === 'google' || Boolean(user?.identities?.some((i) => i.provider === 'google' && user?.app_metadata?.provider === 'google'));
  const signOutFlow = signOutFlowFor(anonymous);
  const supportEmail = ENV.VITE_SUPPORT_EMAIL || 'hello@healthiyo.com';

  if (guestError) {
    return (
      <div className="sheet">
        <div className="sheet-head">
          <BackButton onClick={() => setGuestError(null)} />
          <span className="step-count">Account</span>
        </div>
        <div className="card">
          <h2>Couldn't start a new guest</h2>
          <p className="error" role="alert">{guestError}</p>
          <div className="inline-row">
            <button type="button" className="scan-primary" onClick={() => void retryGuest()} disabled={busy}>
              {busy ? 'Trying…' : 'Retry'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Sub-screens -----------------------------------------------------------

  if (view === 'credit-history' || view === 'voice' || view === 'verdicts' || view === 'sources' || view === 'diagnostics') {
    const titles: Record<string, string> = {
      'credit-history': 'Credit history',
      voice: 'Voice',
      verdicts: 'How verdicts work',
      sources: 'Data sources',
      diagnostics: 'Diagnostics',
    };
    return (
      <div className="sheet settings-sub-screen">
        <PageHeader title={titles[view]} onBack={closeActive} />
        {view === 'credit-history' && <CreditHistoryScreen />}
        {view === 'voice' && <VoiceScreen />}
        {view === 'verdicts' && <VerdictsScreen />}
        {view === 'sources' && <SourcesScreen />}
        {view === 'diagnostics' && <DiagnosticsScreen user={user} />}
      </div>
    );
  }

  // --- Sheets (rendered as an overlay; the Account page stays underneath) ------

  const sheetContent =
    view && SHEETS.has(view) ? (
      <>

          {view === 'save' && (
            <>
              <h2>Save your account</h2>
              <p className="hint">Keep your profiles, scans and credits when you come back on another device — and buy credits.</p>
              <label className="field-label" htmlFor="save-email">
                Email
              </label>
              <div className="inline-row">
                <input id="save-email" type="email" value={email} placeholder="you@example.com" onChange={(e) => setEmail(e.target.value)} />
                <button type="button" onClick={() => void sendMagicLink()} disabled={busy}>
                  Send code
                </button>
              </div>
              <div className="inline-row">
                <button type="button" className="secondary" onClick={() => void linkGoogle()} disabled={busy}>
                  Continue with Google
                </button>
              </div>
              {signInSuggested && (
                <button type="button" className="scan-primary" onClick={() => { setError(''); setMessage(''); setSignInSuggested(false); setSignInEmail(email.trim()); setView('signin'); }}>
                  Sign in instead
                </button>
              )}
              <button type="button" className="link-btn" onClick={() => { setError(''); setMessage(''); setSignInSuggested(false); setSignInEmail(email.trim()); setView('signin'); }}>
                Already have an account? Sign in
              </button>
            </>
          )}

          {view === 'signin' && (
            <>
              <h2>Sign in to a saved account</h2>
              <p className="hint">This switches to your saved account on this device. The current guest's profiles, scans and credits stay with the guest.</p>
              <label className="field-label" htmlFor="signin-email">
                Email
              </label>
              <div className="inline-row">
                <input id="signin-email" type="email" value={signInEmail} placeholder="you@example.com" onChange={(e) => setSignInEmail(e.target.value)} />
                <button type="button" onClick={() => void sendSignInLink()} disabled={busy}>
                  Send code
                </button>
              </div>
              <div className="inline-row">
                <button type="button" className="secondary" onClick={() => void signInGoogle()} disabled={busy}>
                  Sign in with Google
                </button>
              </div>
              <button type="button" className="link-btn" onClick={() => { setError(''); setMessage(''); setView('save'); }}>
                New here? Save this guest account
              </button>
            </>
          )}

          {view === 'details' && (
            <>
              <h2>Your details</h2>
              <label className="field-label" htmlFor="details-name">
                Name
              </label>
              <div className="inline-row">
                <input
                  id="details-name"
                  value={detailsName}
                  maxLength={60}
                  placeholder="Your name"
                  onChange={(e) => setDetailsName(e.target.value)}
                />
                <button type="button" onClick={() => void saveName()} disabled={nameBusy}>
                  {nameBusy ? 'Saving…' : 'Save'}
                </button>
              </div>
              <p className="hint">Only shown to you here. Never sent to AI models or shared pages.</p>

              <p className="field-label">Email</p>
              <div className="settings-row settings-row-static details-email-row">
                <span className="settings-row-text">
                  <span className="settings-row-title">{emailAddr ? (emailShown ? emailAddr : maskEmail(emailAddr)) : 'Guest (not saved yet)'}</span>
                </span>
                {emailAddr && !emailShown && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setEmailShown(true);
                      window.setTimeout(() => setEmailShown(false), 10_000);
                    }}
                  >
                    Show
                  </button>
                )}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setError('');
                    setMessage('');
                    setSignInSuggested(false);
                    setEmail(emailAddr);
                    setView('save');
                  }}
                >
                  Change email
                </button>
              </div>

              <p className="field-label">Your age and sex</p>
              {selfProfile ? (
                <div className="inline-row">
                  <span className="settings-row-title details-self-line">
                    {AGE_BAND_LABELS[selfProfile.data.ageBand]} · {SEX_LABELS[selfProfile.data.sex]}
                  </span>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      closeActive();
                      onEditSelf?.(selfProfile);
                    }}
                  >
                    Edit
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="scan-secondary"
                  onClick={() => {
                    const first =
                      (displayName || prefillName).split(' ')[0] ||
                      (emailAddr ? emailAddr.split('@')[0] : '') ||
                      'Me';
                    closeActive();
                    onAddSelf?.(first);
                  }}
                >
                  Add yourself to the family
                </button>
              )}
              <button type="button" className="ghost-btn" onClick={closeActive}>
                Close
              </button>
            </>
          )}

          {view === 'code' && pendingCode && (
            <>
              <h2>Enter the 6-digit code</h2>
              <p className="hint">We sent a code to {pendingCode.email}.</p>
              <input
                className="otp-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-label="6-digit code"
                maxLength={6}
                value={codeInput}
                onChange={(e) => setCodeInput(sanitizeOtpCode(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void verifyCode();
                }}
              />
              <button type="button" className="scan-primary" onClick={() => void verifyCode()} disabled={busy || codeInput.length !== 6}>
                Verify
              </button>
              <button type="button" className="secondary" onClick={() => void resendCode()} disabled={busy || resendIn > 0}>
                {resendIn > 0 ? `Resend code (${resendIn}s)` : 'Resend code'}
              </button>
              <button type="button" className="link-btn" onClick={() => { setError(''); setMessage(''); setView(pendingCode.mode === 'save' ? 'save' : 'signin'); }}>
                Change email
              </button>
              <button type="button" className="ghost-btn" onClick={closeActive}>
                Back
              </button>
            </>
          )}

          {view === 'download' && (
            <>
              <h2>Download my data</h2>
              <p className="hint">Your profiles, scans, reactions, credits, orders and event menus. Photos are never included.</p>
              <button type="button" className="scan-primary" onClick={() => void downloadPdf()} disabled={busy}>
                {busy ? 'Building…' : 'PDF report'}
              </button>
              {pdfFile && typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [pdfFile] }) && (
                <button type="button" className="secondary" onClick={() => void sharePdf()}>
                  Share PDF
                </button>
              )}
              <button type="button" className="secondary" onClick={() => void exportData()} disabled={busy}>
                Machine-readable file (JSON)
              </button>
              <button type="button" className="ghost-btn" onClick={closeActive}>
                Close
              </button>
            </>
          )}

          {view === 'signout' && (
            <>
              {signOutFlow === 'confirm' ? (
                <>
                  <h2>Sign out of this account?</h2>
                  <p className="hint">A fresh guest starts on this device. This account's profiles and credits stay saved.</p>
                  <button type="button" className="scan-primary" onClick={() => void signOut()} disabled={busy}>
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <h2>You're using a guest account</h2>
                  <p className="hint">If you sign out, this guest's profiles, history and credits can't be opened again.</p>
                  <button type="button" className="scan-primary" onClick={() => { setError(''); setMessage(''); setView('save'); }}>
                    Save account first
                  </button>
                  <button type="button" className="danger-btn" onClick={() => void signOut()} disabled={busy}>
                    Sign out anyway
                  </button>
                </>
              )}
              <button type="button" className="ghost-btn" onClick={closeActive}>
                Cancel
              </button>
            </>
          )}

          {view === 'buy' && (
            <>
              <h2>Buy credits</h2>
              <p className="hint">Pay as you go. 1 credit = 1 household scan. Red results are always free.</p>
              {anonymous && <p className="hint">Save your account first to buy credits.</p>}
              <div className="pack-list">
                {PACKS.map((pack) => (
                  <div key={pack.id} className="pack-row">
                    <div>
                      <strong>{pack.credits} scans</strong>
                      <span className="hint"> · {pack.priceLabel}</span>
                    </div>
                    <button type="button" onClick={() => void buy(pack.id)} disabled={busy || anonymous}>
                      Buy
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" className="ghost-btn" onClick={closeActive}>
                Cancel
              </button>
            </>
          )}

          {view === 'clear-history' && (
            <>
              <h2>Clear all history?</h2>
              <p className="hint">Every scan and reaction is deleted. Credits are not refunded.</p>
              <button type="button" className="danger-btn" onClick={() => void clearHistory()} disabled={busy}>
                Clear history
              </button>
              <button type="button" className="ghost-btn" onClick={closeActive}>
                Cancel
              </button>
            </>
          )}

          {message && <p className="hint" role="status">{message}</p>}
          {error && <p className="error" role="alert">{error}</p>}
      </>
    ) : null;

  // --- Home --------------------------------------------------------------------

  const avatarInitial = displayName.slice(0, 1).toUpperCase();
  const accountLine = anonymous ? 'Guest' : signedInWithGoogle ? 'Saved account · Google' : 'Saved account · Email';
  const selfLine = selfProfile ? `${AGE_BAND_LABELS[selfProfile.data.ageBand]} · ${SEX_LABELS[selfProfile.data.sex]}` : '';

  return (
    <section className="settings">
      {/* a. Profile header: tap to open "Your details" */}
      <div className="card settings-profile">
        <button
          type="button"
          className="settings-profile-head settings-profile-btn"
          onClick={() => {
            setDetailsName(prefillName);
            setError('');
            setMessage('');
            setView('details');
          }}
        >
          <span className="avatar settings-avatar" aria-hidden="true">
            {!avatarInitial ? (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="8.5" r="3.5" />
                <path d="M5 20c1-3.6 3.8-5.5 7-5.5s6 1.9 7 5.5" />
              </svg>
            ) : (
              avatarInitial
            )}
          </span>
          <span className="settings-profile-text">
            <span className="settings-profile-name">{displayName || 'Add your name'}</span>
            <span className="hint">{accountLine}</span>
            <span className="hint">{selfLine || 'Add your age and sex'}</span>
          </span>
          <svg className="settings-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
        {anonymous && (
          <div className="guest-banner">
            <p>Save your account so you don't lose your family profiles and credits</p>
            <button type="button" className="scan-primary" onClick={() => { setError(''); setMessage(''); setView('save'); }}>
              Save account
            </button>
            <button type="button" className="link-btn" onClick={() => { setError(''); setMessage(''); setView('signin'); }}>
              Already have an account? Sign in
            </button>
          </div>
        )}
      </div>

      {message && <p className="hint settings-message" role="status">{message}</p>}
      {error && <p className="error settings-message" role="alert">{error}</p>}

      {/* b. Credits */}
      <Group title="Credits">
        <div className="settings-credits">
          <p className="credits-big settings-credits-number">{credits === null ? '…' : credits} credits</p>
          <p className="hint">1 credit = 1 household scan · red is always free</p>
          <button
            type="button"
            className="scan-primary settings-buy-btn"
            onClick={() => {
              setError('');
              setMessage('');
              setView(anonymous ? 'save' : 'buy');
            }}
          >
            Buy credits
          </button>
        </div>
        <Row title="Credit history" onClick={() => setView('credit-history')} />
      </Group>

      {/* c. Family */}
      <Group title="Family">
        <Row
          title="Family profiles"
          value={String(profilesCount)}
          icon={<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="9" r="3.2" /><path d="M3.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5" /><circle cx="17" cy="8" r="2.4" /><path d="M16 13.6c2.4 0 4 1.3 4.6 3.9" /></svg>}
          onClick={onGoProfiles}
        />
        <Row
          title="Set up by voice"
          icon={<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>}
          onClick={onVoiceSetup}
        />
      </Group>

      {/* d. Event menus */}
      <Group title="Event menus">
        <Row
          title="My event menus"
          subtitle={anonymous ? 'Save your account to publish a menu' : undefined}
          value={anonymous ? undefined : menusCount === null ? '…' : String(menusCount)}
          icon={<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h5" /></svg>}
          onClick={() => {
            if (anonymous) setView('save');
            else onShowMenus();
          }}
        />
      </Group>

      {/* e. App */}
      <Group title="App">
        <SwitchRow
          title="Read results aloud"
          checked={speakOn}
          onChange={toggleSpeak}
          icon={<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5L6 9H3v6h3l5 4V5z" /><path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10" /></svg>}
        />
        <Row
          title="Voice"
          value={voiceLabel}
          icon={<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M8 10v4M12 7v10M16 10v4" /></svg>}
          onClick={openVoice}
        />
        {!installed && (
          <Row
            title="Install app"
            icon={<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M12 14V4M8 8l4-4 4 4" /><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" /></svg>}
            onClick={onShowInstall}
          />
        )}
        <div className="settings-row settings-row-static">
          <Icon>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>
          </Icon>
          <span className="settings-row-text">
            <span className="settings-row-title">Language</span>
            <span className="settings-row-sub">Speak in any language during voice setup</span>
          </span>
          <span className="settings-row-value">English</span>
        </div>
      </Group>

      {/* f. Help and about */}
      <Group title="Help and about">
        <Row title="How verdicts work" onClick={() => setView('verdicts')} />
        <Row title="Coming soon" onClick={onShowComingSoon} />
        <Row title="Contact support" href={`mailto:${supportEmail}`} />
        {showDiagnostics && <Row title="Diagnostics" onClick={() => setView('diagnostics')} />}
        <div className="settings-row settings-row-static">
          <span className="settings-row-text">
            <span className="settings-row-title">Version</span>
          </span>
          <span className="settings-row-value">
            {APP_VERSION} ({GIT_SHA})
          </span>
        </div>
      </Group>

      {/* g. Privacy and data */}
      <Group title="Privacy and data">
        <Row title="Privacy policy" href="/privacy" />
        <Row title="Terms of use" href="/terms" />
        <Row title="Download my data" onClick={() => { setPdfFile(null); setError(''); setMessage(''); setView('download'); }} />
        <Row title="Clear history" onClick={() => setView('clear-history')} />
        <Row title="Data sources" onClick={() => setView('sources')} />
      </Group>

      {/* h. Sign out */}
      <div className="settings-group">
        <div className="settings-card">
          <button type="button" className="settings-row settings-signout" onClick={() => { setError(''); setMessage(''); setView('signout'); }}>
            <span className="settings-row-title settings-row-avoid">Sign out</span>
          </button>
        </div>
      </div>

      {/* i. Delete account */}
      <div className="settings-delete">
        <button
          type="button"
          className="link-btn danger"
          onClick={() => {
            setConfirmDelete(true);
            setDeleteWord('');
            setError('');
            setMessage('');
          }}
        >
          Delete account and data
        </button>
      </div>

      {/* j. Footer */}
      <footer className="settings-footer">
        <img src="/brand/lockup-960.png" alt="Healthiyo" width={120} />
        <p>Not medical advice. Built with Claude Code on Fireworks Nexus.</p>
      </footer>

      {sheetContent && (
        <Sheet onClose={closeActive} label={view ?? 'Account'} className="settings-sheet">
          {sheetContent}
        </Sheet>
      )}

      {confirmDelete && (
        <Sheet onClose={closeConfirmDelete} label="Delete account" className="settings-sheet">
          <h2>Delete my account and data</h2>
          <p>This permanently deletes this account and everything in it:</p>
          <ul className="plain-list">
            <li>Family profiles — nicknames, age bands, conditions, allergies and trigger foods</li>
            <li>Scan history and verdicts</li>
            <li>Reaction log</li>
            <li>Credits and credit history</li>
            <li>Event menus you published</li>
            <li>Label photos</li>
          </ul>
          <p className="hint">Unused credits are lost and not refunded. This cannot be undone.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <label className="field-label" htmlFor="delete-confirm">
            Type DELETE to confirm
          </label>
          <div className="inline-row">
            <input id="delete-confirm" value={deleteWord} autoComplete="off" onChange={(e) => setDeleteWord(e.target.value)} />
            <button type="button" className="danger-btn" onClick={() => void confirmDeleteAccount()} disabled={deleteWord !== 'DELETE' || busy}>
              Delete account
            </button>
          </div>
        </Sheet>
      )}
    </section>
  );
}

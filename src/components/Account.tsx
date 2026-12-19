import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { PACKS } from '../../shared/credits';
import { isIdentityTakenError } from '../../shared/auth';
import { deleteAccountApi, downloadExport } from '../lib/account';
import { isStandalone } from '../lib/install';
import { useBackLayer } from '../lib/useBackLayer';
import BackButton from './BackButton';
import { api, ensureUser, supabase } from '../lib/supabase';

interface Props {
  user: User | null;
  credits: number | null;
  onCreditsChanged: () => void;
  onAccountSwitched: () => void;
  onShowInstall: () => void;
  onShowRouting: () => void;
  onShowComingSoon: () => void;
  onShowMenus: () => void;
}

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

export default function Account({ user, credits, onCreditsChanged, onAccountSwitched, onShowInstall, onShowRouting, onShowComingSoon, onShowMenus }: Props) {
  const [email, setEmail] = useState('');
  const [signInEmail, setSignInEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteWord, setDeleteWord] = useState('');
  const closeConfirmDelete = useBackLayer({
    id: 'delete-account',
    kind: 'dialog',
    active: confirmDelete,
    onClose: () => {
      setConfirmDelete(false);
      setDeleteWord('');
      setError('');
    },
  });

  const anonymous = user?.is_anonymous === true;

  const authErrorText = (err: unknown) =>
    isIdentityTakenError(err)
      ? 'That email already has an account. Use Sign in instead.'
      : err instanceof Error
        ? err.message
        : String(err);

  const sendMagicLink = async () => {
    if (!supabase) return;
    setError('');
    setMessage('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.updateUser({ email: email.trim() }, { emailRedirectTo: window.location.origin });
      if (err) throw err;
      setMessage('Check your email to confirm and save your account. Your profiles, scans and credits stay on this same account.');
    } catch (err) {
      setError(authErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const linkGoogle = async () => {
    if (!supabase) return;
    setError('');
    setMessage('');
    try {
      const { error: err } = await supabase.auth.linkIdentity({ provider: 'google', options: { redirectTo: window.location.origin } });
      if (err) throw err;
    } catch (err) {
      setError(authErrorText(err));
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
    try {
      const { error: err } = await supabase.auth.signInWithOtp({
        email: signInEmail.trim(),
        options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
      });
      if (err) throw err;
      setMessage('Check your email for a sign-in link.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const signInGoogle = async () => {
    if (!supabase) return;
    setError('');
    setMessage('');
    try {
      const { error: err } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
      if (err) throw err;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const signOut = async () => {
    if (!supabase) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.signOut();
      if (err) throw err;
      await ensureUser();
      onAccountSwitched();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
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

  if (confirmDelete) {
    return (
      <div className="sheet">
        <div className="sheet-head">
          <BackButton onClick={closeConfirmDelete} />
          <span className="step-count">Delete account</span>
        </div>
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
          <input
            id="delete-confirm"
            value={deleteWord}
            autoComplete="off"
            onChange={(e) => setDeleteWord(e.target.value)}
          />
          <button
            type="button"
            className="danger-btn"
            onClick={() => void confirmDeleteAccount()}
            disabled={deleteWord !== 'DELETE' || busy}
          >
            Delete account
          </button>
        </div>
      </div>
    );
  }

  return (
    <section>
      <div className="card">
        <h2>{anonymous ? 'Save your account' : 'Account'}</h2>
        {anonymous ? (
          <>
            <p>
              You are using a guest account. Save it to keep your profiles, scans and credits when you come back on another
              device — and to buy credits.
            </p>
            <label className="field-label" htmlFor="save-email">
              Email
            </label>
            <div className="inline-row">
              <input
                id="save-email"
                type="email"
                value={email}
                placeholder="you@example.com"
                onChange={(e) => setEmail(e.target.value)}
              />
              <button type="button" onClick={() => void sendMagicLink()} disabled={busy}>
                Send link
              </button>
            </div>
            <div className="inline-row">
              <button type="button" className="secondary" onClick={() => void linkGoogle()} disabled={busy}>
                Continue with Google
              </button>
            </div>

            <h3>Sign in to a saved account</h3>
            <p className="hint">
              This switches to your saved account on this device. The current guest's profiles, scans and credits stay with the guest.
            </p>
            <label className="field-label" htmlFor="signin-email">
              Email
            </label>
            <div className="inline-row">
              <input
                id="signin-email"
                type="email"
                value={signInEmail}
                placeholder="you@example.com"
                onChange={(e) => setSignInEmail(e.target.value)}
              />
              <button type="button" onClick={() => void sendSignInLink()} disabled={busy}>
                Send sign-in link
              </button>
            </div>
            <div className="inline-row">
              <button type="button" className="secondary" onClick={() => void signInGoogle()} disabled={busy}>
                Sign in with Google
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              Signed in{user?.email ? ` as ${user.email}` : ''}. Profiles, scans and credits are saved to this account.
            </p>
            <div className="inline-row">
              <button type="button" className="secondary" onClick={() => void signOut()} disabled={busy}>
                Sign out
              </button>
            </div>
            <p className="hint">Signing out starts a fresh guest on this device. This account's profiles and credits stay saved.</p>
          </>
        )}
        {message && <p className="hint" role="status">{message}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>

      <div className="card">
        <h2>Scan credits</h2>
        <p className="credits-big">{credits === null ? '…' : credits} credits</p>
        <p className="hint">Pay as you go. 1 credit = 1 household scan. No subscription. Free: 20 at sign-up, plus 5 each month.</p>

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
        <p className="hint">Red results are always free, even with 0 credits.</p>
      </div>

      <div className="card">
        <div className="inline-row">
          {isStandalone() ? (
            <span className="hint">Healthiyo is installed on this device.</span>
          ) : (
            <button type="button" className="secondary" onClick={onShowInstall}>
              Install app
            </button>
          )}
          <button type="button" className="secondary" onClick={onShowRouting}>
            Routing panel
          </button>
          <button type="button" className="secondary" onClick={onShowComingSoon}>
            Coming soon
          </button>
          <button type="button" className="secondary" onClick={onShowMenus}>
            Event menus
          </button>
        </div>
      </div>

      <div className="card">
        <h2>Your data</h2>
        <div className="inline-row">
          <button type="button" className="secondary" onClick={() => void exportData()} disabled={busy}>
            Download my data
          </button>
        </div>
        <p className="hint">
          One JSON file with your profiles, scans, reactions, credits, orders and event menus. Photos are not included.
        </p>
        <p className="hint">
          <a href="/privacy">Privacy policy</a> · <a href="/terms">Terms of use</a>
        </p>
        <div className="inline-row">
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
            Delete my account and data
          </button>
        </div>
      </div>
    </section>
  );
}

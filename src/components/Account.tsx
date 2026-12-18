import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { PACKS } from '../../shared/credits';
import { api, supabase } from '../lib/supabase';

interface Props {
  user: User | null;
  credits: number | null;
  onCreditsChanged: () => void;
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

export default function Account({ user, credits, onCreditsChanged, onShowRouting, onShowComingSoon, onShowMenus }: Props) {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const anonymous = user?.is_anonymous === true;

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
      setError(err instanceof Error ? err.message : String(err));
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
      setError(err instanceof Error ? err.message : String(err));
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
          </>
        ) : (
          <p>
            Signed in{user?.email ? ` as ${user.email}` : ''}. Profiles, scans and credits are saved to this account.
          </p>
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
    </section>
  );
}

import { useState } from 'react';
import { signInWithGoogle, supabase } from '../lib/supabase';

const WELCOMED_KEY = 'healthiyo.welcomed';

export function hasSeenWelcome(): boolean {
  return localStorage.getItem(WELCOMED_KEY) === 'yes';
}

interface Props {
  onGetStarted: () => void;
}

/** First-open welcome screen (mock 7). Shown once; remembered in localStorage. */
export default function Welcome({ onGetStarted }: Props) {
  const [signIn, setSignIn] = useState(false);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const getStarted = () => {
    localStorage.setItem(WELCOMED_KEY, 'yes');
    onGetStarted();
  };

  const sendSignInLink = async () => {
    if (!supabase) return;
    setError('');
    setMessage('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
      });
      if (err) throw err;
      setMessage('Check your email for a sign-in link. You can keep using the app as a guest meanwhile.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="welcome">
      <img src="/brand/lockup-960.png" alt="Healthiyo" width={240} className="welcome-lockup" />

      <h1>Is it right for everyone in your family?</h1>
      <p className="lead">Scan a barcode or photograph a label. Everyone you add gets their own answer, in one scan.</p>

      <ul className="value-rows">
        <li>
          <span className="value-icon blue" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M13 3L5 14h6l-1 7 8-11h-6z" />
            </svg>
          </span>
          Food and skincare, in one app
        </li>
        <li>
          <span className="value-icon red" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="9" cy="8" r="3.5" />
              <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
              <path d="M17 8h4M19 6v4" />
            </svg>
          </span>
          Every family member, one verdict each
        </li>
        <li>
          <span className="value-icon green" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 12v7M9 8v11M14 13v6M19 5v14" />
            </svg>
          </span>
          Reads the verdict aloud
        </li>
      </ul>

      <div className="spacer" />

      {signIn ? (
        <>
          <label className="field-label" htmlFor="welcome-email">
            Email
          </label>
          <div className="inline-row">
            <input
              id="welcome-email"
              type="email"
              value={email}
              placeholder="you@example.com"
              onChange={(e) => setEmail(e.target.value)}
            />
            <button type="button" className="primary-btn" onClick={() => void sendSignInLink()} disabled={busy}>
              Send link
            </button>
          </div>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              setError('');
              void signInWithGoogle().catch((err) => setError(err instanceof Error ? err.message : String(err)));
            }}
          >
            Sign in with Google
          </button>
          <button type="button" className="ghost-btn" onClick={getStarted}>
            Continue as a guest
          </button>
        </>
      ) : (
        <>
          <button type="button" className="primary-btn" onClick={getStarted}>
            Get started
          </button>
          <button type="button" className="ghost-btn" onClick={() => setSignIn(true)}>
            I already have an account
          </button>
        </>
      )}

      {message && <p className="hint" role="status">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <p className="fine">
        You start as a guest, no sign-up. Save your account any time to keep it on other phones. Not medical advice.
      </p>
    </div>
  );
}

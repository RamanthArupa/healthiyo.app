import { useEffect, useState } from 'react';
import {
  canPromptInstall,
  dismissInstall,
  isInAppBrowser,
  isIOSSafari,
  isStandalone,
  logInstallEvent,
  promptInstall,
  subscribeInstall,
} from '../lib/install';
import { useBackLayer, useSwipeDown } from '../lib/useBackLayer';

interface Props {
  /** Shows the sheet; also records install_prompt_shown. */
  open: boolean;
  onClose: () => void;
}

type Mode = 'android' | 'ios-safari' | 'ios-inapp' | null;

function currentMode(): Mode {
  if (isStandalone()) return null;
  if (canPromptInstall()) return 'android';
  if (isInAppBrowser()) return 'ios-inapp';
  if (isIOSSafari()) return 'ios-safari';
  return null;
}

/** Install sheet (mock 8): Android/desktop prompt, or iOS Safari steps. */
export default function InstallPrompt({ open, onClose }: Props) {
  const [, setTick] = useState(0);
  useEffect(() => subscribeInstall(() => setTick((t) => t + 1)), []);

  const mode = open ? currentMode() : null;
  const close = useBackLayer({ id: 'install-sheet', kind: 'sheet', active: mode !== null, onClose });
  const swipe = useSwipeDown(close);

  useEffect(() => {
    if (mode) void logInstallEvent('install_prompt_shown');
  }, [mode]);

  if (!mode) return null;

  const install = async () => {
    if (mode !== 'android') return;
    const accepted = await promptInstall();
    if (accepted) {
      await logInstallEvent('install_accepted');
      close();
    }
  };

  const notNow = () => {
    dismissInstall();
    close();
  };

  return (
    <div className="install-backdrop" role="dialog" aria-modal="true" aria-label="Install Healthiyo">
      <section className="install-sheet" {...swipe}>
        <div className="install-grabber" aria-hidden="true" />
        <div className="install-head">
          <span className="install-icon" aria-hidden="true">
            <img src="/pwa-192.png" alt="" width={44} height={44} />
          </span>
          <div>
            <h2>Add Healthiyo to your home screen</h2>
            <p>Opens full screen, straight to the scanner.</p>
          </div>
        </div>

        {mode === 'android' && (
          <>
            <ul className="install-list">
              <li>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M13 3L5 14h6l-1 7 8-11h-6z" />
                </svg>
                One tap from the shop shelf
              </li>
              <li>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="6" y="2.5" width="12" height="19" rx="3" />
                  <path d="M11 18.5h2" />
                </svg>
                No app store, small download
              </li>
              <li>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
                </svg>
                Your profiles stay on your account
              </li>
            </ul>
            <button type="button" className="primary-btn" onClick={() => void install()}>
              Install
            </button>
            <button type="button" className="ghost-btn" onClick={notNow}>
              Not now
            </button>
          </>
        )}

        {mode === 'ios-safari' && (
          <>
            <ul className="install-list">
              <li>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 14V4M8 8l4-4 4 4" />
                  <path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />
                </svg>
                Tap Share{' '}
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-label="Share icon" role="img">
                  <rect x="6" y="10" width="12" height="11" rx="2" />
                  <path d="M12 15V3M8.5 6.5L12 3l3.5 3.5" />
                </svg>{' '}
                at the bottom of Safari
              </li>
              <li>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="5" y="5" width="14" height="14" rx="3" />
                  <path d="M12 8v8M8 12h8" />
                </svg>
                Then tap Add to Home Screen
              </li>
            </ul>
            <button type="button" className="primary-btn" onClick={onClose}>
              Got it
            </button>
            <button type="button" className="ghost-btn" onClick={notNow}>
              Not now
            </button>
          </>
        )}

        {mode === 'ios-inapp' && (
          <>
            <p className="hint">You are in an in-app browser. Open this page in Safari to install.</p>
            <button type="button" className="primary-btn" onClick={onClose}>
              Got it
            </button>
            <button type="button" className="ghost-btn" onClick={notNow}>
              Not now
            </button>
          </>
        )}
      </section>
    </div>
  );
}

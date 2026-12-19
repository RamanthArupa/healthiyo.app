// Share sheet (mock 22): preview of the WhatsApp text with two privacy toggles.

import { useMemo, useState } from 'react';
import { buildShareText, shareUrl, type ShareInput } from '../../shared/share';
import { logShare, performShare } from '../lib/share';
import { useBackLayer, useSwipeDown } from '../lib/useBackLayer';

interface Props {
  open: boolean;
  onClose: () => void;
  input: ShareInput;
}

export default function ShareSheet({ open, onClose, input }: Props) {
  const [includeNicknames, setIncludeNicknames] = useState(false);
  const [includeReason, setIncludeReason] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = useBackLayer({ id: 'share-sheet', kind: 'sheet', active: open, onClose });
  const swipe = useSwipeDown(close);

  const text = useMemo(
    () => buildShareText({ ...input, includeNicknames, includeReason }),
    [input, includeNicknames, includeReason],
  );
  const url = shareUrl(input.origin, input.barcode);

  if (!open) return null;

  const send = async (nativeOnly: boolean) => {
    setBusy(true);
    setError('');
    try {
      if (nativeOnly && (typeof navigator === 'undefined' || typeof navigator.share !== 'function')) {
        // "More options" without native share falls back to WhatsApp too.
      }
      const used = await performShare(text, url);
      if (used !== 'cancelled') {
        void logShare(used);
        close();
      }
    } catch {
      setError('Could not open sharing, try again');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="install-backdrop" role="dialog" aria-modal="true" aria-label="Share result" onClick={close}>
      <section className="install-sheet share-sheet" onClick={(e) => e.stopPropagation()} {...swipe}>
        <div className="install-grabber" aria-hidden="true" />
        <h2>Share this result</h2>

        <div className="share-bubble-wrap">
          <div className="share-bubble">
            {text.split('\n').map((line, i) => (
              <p key={i} className={i === 0 ? 'share-title' : i === text.split('\n').length - 2 ? 'share-link' : i === text.split('\n').length - 1 ? 'share-fine' : undefined}>
                {line}
              </p>
            ))}
          </div>
        </div>

        <div className="share-toggles">
          <div className="share-toggle">
            <span>
              Include nicknames
              <span className="share-sub">Off: &quot;1 red, 2 amber&quot; only</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={includeNicknames}
              aria-label="Include nicknames"
              className={`switch${includeNicknames ? ' on' : ''}`}
              onClick={() => setIncludeNicknames((v) => !v)}
            >
              <span className="switch-knob" />
            </button>
          </div>
          <div className="share-toggle">
            <span>
              Include the reason
              <span className="share-sub">Never conditions or allergies by name</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={includeReason}
              aria-label="Include the reason"
              className={`switch${includeReason ? ' on' : ''}`}
              onClick={() => setIncludeReason((v) => !v)}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>

        {error && <p className="error" role="alert">{error}</p>}

        <button type="button" className="wa-btn" onClick={() => void send(false)} disabled={busy}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 20l1.3-3.8A8 8 0 1 1 8 19z" />
            <path d="M9 9.5c.5 2.2 2.3 4 4.5 4.5l1.2-1.2 2 .8-.4 1.6c-3.8.4-7.6-3.4-7.2-7.2l1.6-.4.8 2z" />
          </svg>
          Send on WhatsApp
        </button>
        <button type="button" className="ghost-btn" onClick={() => void send(true)} disabled={busy}>
          More options
        </button>
      </section>
    </div>
  );
}

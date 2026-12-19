// "Discard changes?" prompt for layers with unsaved input, driven by the nav stack.

import { useEffect, useState } from 'react';
import { nav } from '../lib/nav';

export default function DiscardDialog() {
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setPending(nav.pendingDiscard()?.id ?? null);
    sync();
    return nav.subscribe(sync);
  }, []);

  if (!pending) return null;

  return (
    <div className="install-backdrop discard-backdrop" role="alertdialog" aria-modal="true" aria-label="Discard changes?">
      <div className="discard-dialog">
        <p className="fallback-title">Discard changes?</p>
        <p className="hint">What you've entered on this screen will be lost.</p>
        <button type="button" className="scan-primary" onClick={() => nav.keepEditing()}>
          Keep editing
        </button>
        <button type="button" className="scan-secondary" onClick={() => nav.discard()}>
          Discard
        </button>
      </div>
    </div>
  );
}

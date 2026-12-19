// Compare view (mock 21): original vs swap per person, salt / fat / sugars per
// 100 g, and "I'll buy this instead".

import { useState } from 'react';
import type { VerdictStatus } from '../../shared/foodVerdict';
import { STATUS_WORDS } from '../../shared/household';
import { takeSwap, type SwapItem } from '../lib/swaps';

interface Props {
  originalBarcode: string;
  originalName: string;
  originalStatuses: { label: string; status: VerdictStatus }[];
  originalNutrients: { salt?: number | null; fat?: number | null; sugars?: number | null };
  swap: SwapItem;
  onBack: () => void;
}

function fmt(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? `${Number(v.toFixed(2))} g` : '—';
}

export default function SwapCompare({ originalBarcode, originalName, originalStatuses, originalNutrients, swap, onBack }: Props) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const amber = swap.statuses.filter((s) => s.status === 'amber');
  const sentence =
    amber.length > 0
      ? `${amber.map((a) => `${a.label} stays amber: ${a.reason}`).join(' ')} Nobody is worse off.`
      : 'Everyone is green with this swap. Nobody is worse off.';

  const take = async () => {
    setBusy(true);
    setError('');
    try {
      await takeSwap(originalBarcode, swap.barcode);
      setSaved(true);
    } catch {
      setError('Could not save that swap, try again');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet">
      <button type="button" className="link-btn compare-back" onClick={onBack}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" />
        </svg>
        Back to {originalName}
      </button>

      <section className="card">
        <div className="compare-grid compare-head">
          <span>Compare</span>
          <span className="compare-col">{originalName}</span>
          <span className="compare-col">{swap.name}</span>
        </div>

        {swap.statuses.map((s) => {
          const orig = originalStatuses.find((o) => o.label === s.label);
          return (
            <div key={s.label} className="compare-grid compare-row">
              <span className="k">{s.label}</span>
              <span className="compare-col">
                {orig && (
                  <>
                    <span className={`dot status-bg-${orig.status}`} aria-hidden="true" />
                    {STATUS_WORDS[orig.status]}
                  </>
                )}
              </span>
              <span className="compare-col">
                <span className={`dot status-bg-${s.status}`} aria-hidden="true" />
                {STATUS_WORDS[s.status]}
              </span>
            </div>
          );
        })}

        <div className="compare-grid compare-row">
          <span className="k">Salt /100 g</span>
          <span className="compare-col">{fmt(originalNutrients.salt)}</span>
          <span className="compare-col">{fmt(swap.nutrients.salt)}</span>
        </div>
        <div className="compare-grid compare-row">
          <span className="k">Fat /100 g</span>
          <span className="compare-col">{fmt(originalNutrients.fat)}</span>
          <span className="compare-col">{fmt(swap.nutrients.fat)}</span>
        </div>
        <div className="compare-grid compare-row">
          <span className="k">Sugars /100 g</span>
          <span className="compare-col">{fmt(originalNutrients.sugars)}</span>
          <span className="compare-col">{fmt(swap.nutrients.sugars)}</span>
        </div>

        <p className="hint compare-sentence">{sentence}</p>
      </section>

      <div className="compare-note">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
        <p>Allergen panels verified for everyone. Swaps are hidden when a panel can't be verified.</p>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}{' '}
          <button type="button" className="link-btn inline-link" onClick={() => void take()}>
            Try again
          </button>
        </p>
      )}

      <button type="button" className="full-btn" onClick={() => void take()} disabled={busy || saved}>
        {saved ? 'Saved' : busy ? 'Saving…' : "I'll buy this instead"}
      </button>
      <p className="hint center-hint">
        {saved ? 'Saved to History so you can find it next time.' : 'Free — saved to History so you can find it next time.'}
      </p>
    </div>
  );
}

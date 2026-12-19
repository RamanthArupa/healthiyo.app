// "Better for everyone" card: loads swaps automatically under red or amber
// food results and lists the top 3. Shared by the barcode result (Scan) and the
// label result (LabelScan).

import { useEffect, useState } from 'react';
import { STATUS_WORDS } from '../../shared/household';
import type { VerdictStatus } from '../../shared/foodVerdict';
import { api } from '../lib/supabase';
import type { SwapItem, SwapList } from '../lib/swaps';
import Sparkle from './Sparkle';

interface Props {
  barcode: string;
  productName: string;
  strictestStatus: VerdictStatus;
  onPick: (swap: SwapItem) => void;
  /** Reports the best swap (for the share text) whenever it changes. */
  onBestSwap?: (swap: SwapItem | null) => void;
}

export default function SwapsCard({ barcode, productName, strictestStatus, onPick, onBestSwap }: Props) {
  const [swaps, setSwaps] = useState<SwapList | null>(null);
  const [loading, setLoading] = useState(false);
  const active = strictestStatus === 'red' || strictestStatus === 'amber';

  useEffect(() => {
    if (!active || !barcode) return;
    let cancelled = false;
    setSwaps(null);
    setLoading(true);
    api(`/api/swaps/${barcode}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('swaps');
        return (await res.json()) as SwapList;
      })
      .then((body) => {
        if (!cancelled) setSwaps(body);
      })
      .catch(() => {
        if (!cancelled) setSwaps({ candidates: [] });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, barcode]);

  useEffect(() => {
    onBestSwap?.(swaps?.candidates[0] ?? null);
  }, [swaps, onBestSwap]);

  if (!active) return null;
  if (!loading && !swaps?.retryLater && !(swaps && swaps.candidates.length > 0)) return null;

  return (
    <div className="swaps-card">
      <p className="field-label">Better for everyone</p>
      {loading && <Sparkle size={64} label="Finding swaps" />}
      {!loading && swaps?.retryLater && <p className="hint">Swaps will appear next time</p>}
      {!loading && swaps && swaps.candidates.length > 0 && (
        <>
          <ul className="plain-list">
            {swaps.candidates.slice(0, 3).map((c) => (
              <li key={c.barcode}>
                <button type="button" className="swap-row-btn" onClick={() => onPick(c)}>
                  <span className="swap-main">
                    <strong>{c.name}</strong>
                    {c.brand && <span className="hint"> · {c.brand}</span>}
                    {c.sponsored && <span className="pill"> Sponsored</span>}
                  </span>
                  <span className="swap-meta">
                    <span className="swap-dots">
                      {c.statuses.map((s) => (
                        <span
                          key={s.label}
                          className={`dot status-bg-${s.status}`}
                          role="img"
                          aria-label={`${s.label}: ${STATUS_WORDS[s.status]}`}
                          title={`${s.label}: ${STATUS_WORDS[s.status]}`}
                        />
                      ))}
                    </span>
                    {c.delta && <span className="swap-delta">{c.delta}</span>}
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M9 5l7 7-7 7" />
                    </svg>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="hint">Nobody gets red, and nobody is worse off than with {productName}.</p>
        </>
      )}
    </div>
  );
}

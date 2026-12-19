import { useEffect, useState } from 'react';
import { listNotifyMe, setNotifyMe } from '../lib/events';
import { useBackLayer } from '../lib/useBackLayer';
import BackButton from './BackButton';

interface Props {
  onClose: () => void;
}

/** Future rule packs, in launch order. Ids match the events allowlist (supabase/migrations/0003_events.sql). */
const PACKS: { id: string; title: string; detail: string; next?: boolean }[] = [
  { id: 'gut-comfort', title: 'Gut comfort', detail: 'Flags ingredients commonly linked to bloating and gas.', next: true },
  { id: 'ibs-low-fodmap', title: 'IBS low-FODMAP mode', detail: 'A low-FODMAP filter for IBS profiles.' },
  { id: 'lunchbox-check', title: 'Lunchbox check', detail: 'One verdict for a whole lunchbox, item by item.' },
  { id: 'ultra-processed-score', title: 'Ultra-processed score', detail: 'A processing score from the ingredient list.' },
  { id: 'blood-sugar', title: 'Blood sugar friendly', detail: 'Steadier-blood-sugar picks for blood sugar concerns.' },
  { id: 'heart-blood-pressure', title: 'Heart and blood pressure', detail: 'Lower-salt, lower-saturates picks for heart health.' },
  { id: 'pregnancy-breastfeeding', title: 'Pregnancy and breastfeeding', detail: 'Extra checks while pregnant or breastfeeding.' },
  { id: 'halal-vegan-jain', title: 'Halal, vegan and Jain', detail: 'Diet checks that also cover Jain restrictions.' },
  { id: 'calorie-logging', title: 'Calorie logging', detail: 'Log what you ate and see your daily total.' },
];

export default function ComingSoon({ onClose }: Props) {
  const [notified, setNotified] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const close = useBackLayer({ id: 'coming-soon', kind: 'screen', active: true, onClose });

  useEffect(() => {
    listNotifyMe()
      .then((sources) => setNotified(new Set(sources)))
      .catch(() => {});
  }, []);

  const toggle = async (id: string) => {
    const on = !notified.has(id);
    setError('');
    try {
      await setNotifyMe(id, on);
      setNotified((prev) => {
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="sheet">
      <div className="sheet-head">
        <BackButton onClick={close} />
        <span className="step-count">Coming soon</span>
      </div>

      <div className="card">
        <h2>Coming soon</h2>
        <p className="hint">
          These rule packs are not built yet. Healthiyo today covers barcode and label checks for food and cosmetics.
        </p>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      {PACKS.map((pack) => (
        <div key={pack.id} className="card">
          <div className="section-head">
            <h3>{pack.title}</h3>
            {pack.next && <span className="pill">Next</span>}
          </div>
          <p className="hint">{pack.detail}</p>
          <div className="settings-row settings-row-static coming-switch-row">
            <span className="settings-row-text">
              <span className="settings-row-title">Notify me</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={notified.has(pack.id)}
              aria-label={`Notify me about ${pack.title}`}
              className={`switch${notified.has(pack.id) ? ' on' : ''}`}
              onClick={() => void toggle(pack.id)}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { listNotifyMe, setNotifyMe } from '../lib/events';
import { useBackLayer } from '../lib/useBackLayer';
import PageHeader from './ui/PageHeader';

interface Props {
  onClose: () => void;
  /** Opens the demo event menu in-app (the same route the scanner uses). */
  onOpenMenu?: (slug: string) => void;
}

const DEMO_SLUG = 'demomenu01';

/** Future rule packs, in launch order. Ids match the events allowlist (0003 + 0011). */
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

export default function ComingSoon({ onClose, onOpenMenu }: Props) {
  const [notified, setNotified] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [qr, setQr] = useState('');
  const close = useBackLayer({ id: 'coming-soon', kind: 'screen', active: true, onClose });
  const demoUrl = `${window.location.origin}/m/${DEMO_SLUG}`;

  useEffect(() => {
    listNotifyMe()
      .then((sources) => setNotified(new Set(sources)))
      .catch(() => {});
    QRCode.toDataURL(demoUrl, { margin: 1, width: 240 })
      .then(setQr)
      .catch(() => {});
  }, [demoUrl]);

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
      <PageHeader title="Coming soon" onBack={close} />

      {/* Event and restaurant menus: the permanent demo. Always visible. */}
      <div className="card demo-menu-card">
        <div className="section-head">
          <h3>Event and restaurant menus</h3>
          <span className="pill">Preview</span>
        </div>
        <p className="hint">
          Scan the QR code on a restaurant or event menu and see which dishes suit each person in your family.
          Made-without labels come from the kitchen; always tell staff about severe allergies.
        </p>
        <div className="demo-menu-row">
          {qr && <img src={qr} alt="QR code for the demo menu" width={96} height={96} />}
          <div className="demo-menu-actions">
            <a
              className="scan-primary demo-open"
              href={demoUrl}
              onClick={(e) => {
                if (onOpenMenu) {
                  e.preventDefault();
                  onOpenMenu(DEMO_SLUG);
                }
              }}
            >
              Try the demo menu
            </a>
            <span className="hint">Sample data</span>
          </div>
        </div>
        <div className="settings-row settings-row-static coming-switch-row">
          <span className="settings-row-text">
            <span className="settings-row-title">Notify me</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={notified.has('event-menus')}
            aria-label="Notify me about event and restaurant menus"
            className={`switch${notified.has('event-menus') ? ' on' : ''}`}
            onClick={() => void toggle('event-menus')}
          >
            <span className="switch-knob" />
          </button>
        </div>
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

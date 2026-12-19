// "Try the demo menu" card: QR code for the synthetic sample menu, built from
// the app's own origin. Shown only on the Scan home.

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

const DEMO_SLUG = 'demomenu01';

interface Props {
  /** Opens the demo menu in-app; falls back to a normal link when absent. */
  onOpen?: () => void;
}

export default function DemoMenuCard({ onOpen }: Props) {
  const [qr, setQr] = useState('');
  const url = `${window.location.origin}/m/${DEMO_SLUG}`;

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 240 })
      .then(setQr)
      .catch(() => {});
  }, [url]);

  return (
    <div className="card demo-menu-card">
      <div className="section-head">
        <h3>Try the demo menu</h3>
        <span className="pill">Sample data</span>
      </div>
      <p className="hint">A sample restaurant menu with 14 dishes. Checking it is free.</p>
      <div className="demo-menu-row">
        {qr && <img src={qr} alt="QR code for the demo menu" width={96} height={96} />}
        <a
          className="scan-secondary demo-open"
          href={url}
          onClick={(e) => {
            if (onOpen) {
              e.preventDefault();
              onOpen();
            }
          }}
        >
          Open
        </a>
      </div>
    </div>
  );
}

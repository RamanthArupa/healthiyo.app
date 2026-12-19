// "Try the demo menu" card: QR code for the synthetic sample menu, built from
// the app's own origin. Shown on Event menus and on the Scan tab's empty state.

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

const DEMO_SLUG = 'demomenu01';

export default function DemoMenuCard() {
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
        <a className="scan-secondary demo-open" href={url} target="_blank" rel="noreferrer">
          Open
        </a>
      </div>
    </div>
  );
}

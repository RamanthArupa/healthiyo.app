// Public shared product page (mock 23): /p/:barcode. No sign-in; shows the
// product only — never who shared it.

import { useEffect, useState } from 'react';
import type { LightBand, LightNutrient } from '../../shared/trafficLights';
import BackButton from './BackButton';

interface PublicProductData {
  barcode: string;
  name: string;
  brand: string | null;
  size: string | null;
  kind: 'food' | 'cosmetic';
  isDrink: boolean;
  lights: { nutrient: LightNutrient; value: number; band: LightBand }[];
  contains: string | null;
  mayContain: string | null;
}

const LABELS: Record<LightNutrient, string> = { fat: 'Fat', saturates: 'Saturates', sugars: 'Sugars', salt: 'Salt' };
const BAND_WORDS: Record<LightBand, string> = { red: 'High', amber: 'Medium', green: 'Low' };

function logPublicEvent(name: 'shared_page_view' | 'shared_page_cta'): void {
  void fetch('/api/public/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  }).catch(() => {});
}

export default function PublicProduct({ barcode, onBack }: { barcode: string; onBack?: () => void }) {
  const [product, setProduct] = useState<PublicProductData | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    logPublicEvent('shared_page_view');
    fetch(`/api/public/product/${barcode}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('not found');
        setProduct((await res.json()) as PublicProductData);
      })
      .catch(() => setError(true));
  }, [barcode]);

  const per = product?.isDrink ? '100 ml' : '100 g';

  return (
    <div className="shared-page">
      <header className="shared-header">
        {onBack && <BackButton onClick={onBack} />}
        <span className="brand-logos">
          <img src="/brand/mark-128.png" alt="" width={28} aria-hidden="true" />
          <img src="/brand/wordmark-480.png" alt="Healthiyo" height={18} />
        </span>
        <a href="/" className="shared-open">
          Open app
        </a>
      </header>

      <main className="shared-main">
        <p className="hint">Shared with you from Healthiyo</p>

        {error && (
          <section className="card">
            <h1>Product not found</h1>
            <p className="hint">We couldn't load this product right now.</p>
          </section>
        )}

        {!product && !error && <section className="card"><p className="hint">Loading…</p></section>}

        {product && (
          <section className="card shared-card">
            <h1>{product.name}</h1>
            <p className="hint shared-sub">
              {[product.brand, product.size].filter(Boolean).join(' · ')}
            </p>
            {product.lights.length > 0 && (
              <>
                <p className="shared-label">Traffic lights per {per} (UK FSA)</p>
                <div className="light-grid">
                  {product.lights.map((l) => (
                    <div key={l.nutrient} className={`light-tile light-${l.band}`}>
                      <p className="light-name">{LABELS[l.nutrient]}</p>
                      <p className="light-value">{Number(l.value.toFixed(2))} g</p>
                      <p className="light-band">{BAND_WORDS[l.band]}</p>
                    </div>
                  ))}
                </div>
              </>
            )}
            <p className="hint shared-allergens">
              {product.contains ? `Contains: ${product.contains}.` : 'No allergen statement listed.'}{' '}
              {product.mayContain ? `May contain: ${product.mayContain}.` : 'May contain: none listed.'}
            </p>
          </section>
        )}

        <section className="shared-cta">
          <h2>
            Is it safe for <span className="shared-cta-accent">your</span> family?
          </h2>
          <p>Add allergies, eczema triggers and conditions for each person. One scan answers for everyone.</p>
          <a href={`/?scan=${barcode}`} className="shared-cta-btn" onClick={() => logPublicEvent('shared_page_cta')}>
            Check it for my family · 20 free scans
          </a>
        </section>

        <p className="hint shared-footer">
          This page shows the product only. It never shows who shared it or anything about their family. Data: Open Food
          Facts (ODbL). Not medical advice.
        </p>
      </main>
    </div>
  );
}

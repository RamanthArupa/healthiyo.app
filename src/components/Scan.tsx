import { useCallback, useEffect, useRef, useState } from 'react';
import { evaluateFood, type FoodVerdict, type NutrientReading } from '../../shared/foodVerdict';
import { evaluateCosmetic, type CosmeticVerdict } from '../../shared/cosmeticsVerdict';
import { buildHousehold, type HouseholdView } from '../../shared/household';
import { possibleTriggers, splitLabelIngredients, triggerNotes, type ReactionRecord } from '../../shared/reactions';
import type { ProductResult } from '../../shared/product';
import type { ProfileRow } from '../lib/profiles';
import type { ReactionDraft } from '../lib/reactions';
import { api, supabase } from '../lib/supabase';
import { readBarcodeFromImage } from '../lib/barcode';
import LabelScan from './LabelScan';

type AnyVerdict = FoodVerdict | CosmeticVerdict;

interface Props {
  profiles: ProfileRow[];
  reactions: ReactionRecord[];
  selectedId: string;
  onSelect: (id: string) => void;
  onFlagReaction: (draft: ReactionDraft) => void;
}

interface ScanResult {
  product: ProductResult;
  view: HouseholdView<AnyVerdict> | null;
}

const SPEAK_KEY = 'healthiyo.speak';

const NUTRIENT_NAMES: Record<string, string> = {
  fat: 'Fat',
  saturates: 'Saturates',
  sugars: 'Sugars',
  salt: 'Salt',
};

function speakHeadline(text: string) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-GB';
  window.speechSynthesis.speak(utterance);
}

export default function Scan({ profiles, reactions, selectedId, onSelect, onFlagReaction }: Props) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [speakOn, setSpeakOn] = useState(() => localStorage.getItem(SPEAK_KEY) !== 'off');
  const [labelMode, setLabelMode] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const toggleSpeak = () => {
    const next = !speakOn;
    setSpeakOn(next);
    localStorage.setItem(SPEAK_KEY, next ? 'on' : 'off');
    if (!next) window.speechSynthesis?.cancel();
  };

  const lookup = useCallback(
    async (rawCode: string) => {
      const code = rawCode.replace(/\D/g, '');
      if (!/^\d{8,14}$/.test(code)) {
        setError('Enter an 8 to 14 digit barcode.');
        return;
      }
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setError('');
      try {
        const res = await api(`/api/product/${code}`);
        if (res.status === 404) {
          setResult(null);
          setError('Product not found in Open Food Facts or Open Beauty Facts.');
          return;
        }
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `Lookup failed (${res.status})`);
        }
        const product = (await res.json()) as ProductResult;

        let view: HouseholdView<AnyVerdict> | null = null;
        if (product.kind === 'food' && product.food && profiles.length > 0) {
          view = buildHousehold(profiles, (p) => {
            const profile = profiles.find((x) => x.id === p.id)!;
            return evaluateFood(product.food!, profile.data);
          });
        } else if (product.kind === 'cosmetic' && profiles.length > 0) {
          view = buildHousehold(profiles, (p) => {
            const profile = profiles.find((x) => x.id === p.id)!;
            return evaluateCosmetic(product.ingredients, profile.data);
          });
        }
        setResult({ product, view });
        setTyped('');

        if (view) {
          if (speakOn) speakHeadline(`${view.headline}. ${view.strictest.reason}`);
          if (supabase) {
            const rows = view.cards.map((c) => ({
              profile_id: c.profileId,
              barcode: product.barcode,
              source: product.source,
              product: {
                name: product.name,
                brand: product.brand,
                kind: product.kind,
                ingredients: product.ingredients,
                food: product.food,
                imageUrl: product.imageUrl ?? null,
              },
              verdict: c.verdict,
            }));
            const { error: saveError } = await supabase.from('scans').insert(rows);
            if (saveError) console.error('Failed to save scan', saveError);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [profiles, speakOn],
  );

  const captureFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || busyRef.current) return;
    if (!canvasRef.current) canvasRef.current = document.createElement('canvas');
    const canvas = canvasRef.current;
    const scale = Math.min(1, 800 / Math.max(video.videoWidth, 1));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    try {
      const code = await readBarcodeFromImage(ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (code) {
        stopCamera();
        void lookup(code);
      }
    } catch {
      // keep scanning
    }
  }, [lookup, stopCamera]);

  const startCamera = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      setCameraOn(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      timerRef.current = window.setInterval(() => void captureFrame(), 300);
    } catch {
      stopCamera();
      setError('Camera not available. Use a photo or type the barcode.');
    }
  };

  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const code = await readBarcodeFromImage(file);
      if (!code) {
        setError('No barcode found in that photo. Try again closer and brighter.');
        return;
      }
      await lookup(code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that photo.');
    } finally {
      setBusy(false);
    }
  };

  const activeCard = result?.view
    ? (result.view.cards.find((c) => c.profileId === selectedId) ?? result.view.cards.find((c) => c.profileId === result.view!.strictestProfileId)!)
    : null;
  const verdict = activeCard?.verdict ?? null;
  const showingEveryone = selectedId === 'everyone' || !result?.view?.cards.some((c) => c.profileId === selectedId);
  const watchNotes =
    activeCard && result
      ? triggerNotes(
          possibleTriggers(reactions.filter((r) => r.profileId === activeCard.profileId)),
          `${result.product.name} ${result.product.ingredients ?? ''}`,
        )
      : [];

  if (labelMode) {
    return (
      <LabelScan
        profiles={profiles}
        selectedId={selectedId}
        onSelect={onSelect}
        onClose={() => setLabelMode(false)}
      />
    );
  }

  return (
    <section>
      <div className="card">
        <div className="section-head">
          <h2>Scan</h2>
          <label className="check-row speak-toggle">
            <input type="checkbox" checked={speakOn} onChange={toggleSpeak} />
            Read aloud
          </label>
        </div>

        {cameraOn ? (
          <div className="camera-box">
            <video ref={videoRef} playsInline muted className="camera-video" />
            <p className="hint">Hold the barcode inside the frame.</p>
            <button type="button" className="secondary" onClick={stopCamera}>
              Stop camera
            </button>
          </div>
        ) : (
          <div className="inline-row">
            <button type="button" onClick={() => void startCamera()} disabled={busy}>
              Scan with camera
            </button>
            <label className="secondary btn-file">
              Photo
              <input type="file" accept="image/*" capture="environment" onChange={(e) => void onPhoto(e)} hidden />
            </label>
          </div>
        )}

        <div className="inline-row">
          <input
            inputMode="numeric"
            placeholder="Type a barcode number"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void lookup(typed);
            }}
          />
          <button type="button" className="secondary" onClick={() => void lookup(typed)} disabled={busy}>
            Go
          </button>
        </div>

        <div className="inline-row">
          <button type="button" className="secondary" onClick={() => setLabelMode(true)} disabled={busy}>
            Photograph the label
          </button>
        </div>

        {busy && <p className="hint">Looking up…</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>

      {result && (
        <article className="card result-card">
          <p className="hint product-line">
            {result.product.name}
            {result.product.brand ? ` · ${result.product.brand}` : ''}
          </p>

          {result.view && verdict && activeCard ? (
            <>
              <h2 className={`headline status-${result.view.strictest.status}`}>{result.view.headline}</h2>

              <div className="chips" role="group" aria-label="Verdict per person">
                {result.view.cards.map((c) => (
                  <button
                    key={c.profileId}
                    type="button"
                    className={`chip-btn person-chip${!showingEveryone && selectedId === c.profileId ? ' selected' : ''}`}
                    onClick={() => onSelect(!showingEveryone && selectedId === c.profileId ? 'everyone' : c.profileId)}
                  >
                    <span className={`dot status-bg-${c.verdict.status}`} aria-hidden="true" />
                    {c.label}
                  </button>
                ))}
              </div>

              <div className={`verdict-box status-border-${verdict.status}`}>
                <p className="verdict-for">
                  {showingEveryone ? `Strictest: ${activeCard.label}` : activeCard.label} —{' '}
                  <strong className={`status-${verdict.status}`}>{verdict.status.replace('_', ' ')}</strong>
                </p>
                <p className="verdict-reason">{verdict.reason}</p>
                {'saltWorking' in verdict && verdict.saltWorking && (
                  <p className="hint">Salt working: {verdict.saltWorking}</p>
                )}
                {verdict.allergenWarning && <p className="warning-line">Allergen warning: {verdict.allergenWarning}</p>}
                {verdict.status === 'cant_verify' && (
                  <p className="hint">Swaps are blocked until the allergen panel is verified.</p>
                )}
                {verdict.status === 'no_data' && (
                  <p className="hint">No nutrient values were found for this product.</p>
                )}
                {'notes' in verdict && verdict.notes.length > 0 && (
                  <ul className="plain-list">
                    {verdict.notes.map((n) => (
                      <li key={n} className="hint">Note: {n}</li>
                    ))}
                  </ul>
                )}
                {watchNotes.length > 0 && (
                  <ul className="plain-list">
                    {watchNotes.map((n) => (
                      <li key={n} className="watch-note">{n}</li>
                    ))}
                  </ul>
                )}
              </div>

              {'nutrients' in verdict && verdict.nutrients.length > 0 && (
                <div className="nutrient-table">
                  <p className="field-label">Nutrient bands (per 100)</p>
                  <ul className="plain-list">
                    {verdict.nutrients.map((r: NutrientReading) => (
                      <li key={r.nutrient} className="nutrient-row">
                        <span>{NUTRIENT_NAMES[r.nutrient] ?? r.nutrient}</span>
                        <span>{r.value} g</span>
                        <span className={`band status-bg-${r.band}`}>{r.band}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.product.kind === 'food' && (
                <div className="inline-row">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      onFlagReaction({
                        profileId: activeCard.profileId,
                        foodName: result.product.name,
                        source: 'scan',
                        barcode: result.product.barcode,
                        labelIngredients: splitLabelIngredients(result.product.ingredients),
                      })
                    }
                  >
                    Flag a reaction
                  </button>
                </div>
              )}
            </>
          ) : (
            <div>
              <h2>{result.product.name}</h2>
              {profiles.length === 0 && (
                <p className="hint">Add a profile on the Profiles tab to see a household verdict.</p>
              )}
            </div>
          )}
        </article>
      )}
    </section>
  );
}

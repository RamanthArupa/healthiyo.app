import { useCallback, useEffect, useRef, useState } from 'react';
import type { FoodVerdict, FoodProduct, NutrientReading, VerdictStatus } from '../../shared/foodVerdict';
import type { CosmeticVerdict } from '../../shared/cosmeticsVerdict';
import { STATUS_WORDS, STRICTNESS, type HouseholdView } from '../../shared/household';
import { caloriesLine } from '../../shared/calories';
import { possibleTriggers, splitLabelIngredients, triggerNotes, type ReactionRecord } from '../../shared/reactions';
import type { ProductSource } from '../../shared/product';
import type { ProfileRow } from '../lib/profiles';
import type { ReactionDraft } from '../lib/reactions';
import { api } from '../lib/supabase';
import { readBarcodeFromImage } from '../lib/barcode';
import { type SwapItem, type SwapList } from '../lib/swaps';
import type { ShareInput } from '../../shared/share';
import ShareSheet from './ShareSheet';
import LabelScan from './LabelScan';
import StatusIcon from './StatusIcon';
import Sparkle from './Sparkle';
import VoiceBar from './VoiceBar';
import SwapCompare from './SwapCompare';
import { unlockSpeech } from '../lib/speech';
import Burst from './Burst';

type AnyVerdict = FoodVerdict | CosmeticVerdict;

interface Props {
  profiles: ProfileRow[];
  reactions: ReactionRecord[];
  selectedId: string;
  onSelect: (id: string) => void;
  onFlagReaction: (draft: ReactionDraft) => void;
  onCredits: (balance: number) => void;
  onBuyCredits: () => void;
  /** Barcode from a shared /p link (?scan=): scanned once on mount. */
  initialCode?: string | null;
  onInitialDone?: () => void;
}

interface ScanProduct {
  barcode: string;
  name: string;
  brand: string | null;
  kind: 'food' | 'cosmetic';
  source: ProductSource;
  imageUrl?: string | null;
  ingredients: string | null;
  food?: FoodProduct;
}

interface ScanResult {
  product: ScanProduct;
  gate: { unlocked: boolean; reason: string; balance: number };
  household: HouseholdView<AnyVerdict> | null;
}

const NUTRIENT_NAMES: Record<string, string> = {
  fat: 'Fat',
  saturates: 'Saturates',
  sugars: 'Sugars',
  salt: 'Salt',
};

const GATE_LINE: Record<string, string> = {
  paid: '1 credit used',
  already_paid: 'Free — same product scanned again this hour',
  free_red: 'Free — red results are never hidden',
};

export default function Scan({ profiles, reactions, selectedId, onSelect, onFlagReaction, onCredits, onBuyCredits, initialCode, onInitialDone }: Props) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [lastCode, setLastCode] = useState('');
  const [resultSeq, setResultSeq] = useState(0);
  const [swaps, setSwaps] = useState<SwapList | null>(null);
  const [swapsLoading, setSwapsLoading] = useState(false);
  const [compare, setCompare] = useState<SwapItem | null>(null);
  const [showShare, setShowShare] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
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
      setNotFound(false);
      setLastCode(code);
      try {
        const res = await api('/api/scan', {
          method: 'POST',
          body: JSON.stringify({ barcode: code }),
        });
        if (res.status === 404) {
          setResult(null);
          setNotFound(true);
          return;
        }
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `Scan failed (${res.status})`);
        }
        const body = (await res.json()) as ScanResult;
        setResult(body);
        setResultSeq((n) => n + 1);
        setSwaps(null);
        setCompare(null);
        setTyped('');
        onCredits(body.gate.balance);
        if (body.gate.unlocked && body.household) {
          window.dispatchEvent(new CustomEvent('healthiyo:verdict'));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [onCredits],
  );

  // Barcode from a shared /p link (?scan=): scan it once when the screen opens.
  const initialDoneRef = useRef(false);
  useEffect(() => {
    if (initialCode && !initialDoneRef.current) {
      initialDoneRef.current = true;
      void lookup(initialCode);
      onInitialDone?.();
    }
  }, [initialCode, lookup, onInitialDone]);

  // "Better for everyone": load swaps automatically under red or amber food results.
  useEffect(() => {
    if (!result || !result.gate.unlocked || !result.household || result.product.kind !== 'food') return;
    const st = result.household.strictest.status;
    if (st !== 'red' && st !== 'amber') return;
    let cancelled = false;
    setSwaps(null);
    setSwapsLoading(true);
    api(`/api/swaps/${result.product.barcode}`)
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
        if (!cancelled) setSwapsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [result, resultSeq]);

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
      setError('Camera is blocked. Allow camera access for this site in your browser settings, then try again — or type the barcode below.');
    }
  };

  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    unlockSpeech();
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

  if (labelMode) {
    return (
      <LabelScan
        profiles={profiles}
        selectedId={selectedId}
        onSelect={onSelect}
        onCredits={onCredits}
        onBuyCredits={onBuyCredits}
        onClose={() => setLabelMode(false)}
      />
    );
  }

  const household = result?.gate.unlocked ? result.household : null;

  if (compare && result && household) {
    return (
      <SwapCompare
        originalBarcode={result.product.barcode}
        originalName={result.product.name}
        originalStatuses={household.cards.map((c) => ({ label: c.label, status: c.verdict.status }))}
        originalNutrients={result.product.food?.nutrients ?? {}}
        swap={compare}
        onBack={() => setCompare(null)}
      />
    );
  }
  const activeCard = household
    ? (household.cards.find((c) => c.profileId === selectedId) ??
      household.cards.find((c) => c.profileId === household.strictestProfileId)!)
    : null;
  const verdict = activeCard?.verdict ?? null;
  const showingEveryone = selectedId === 'everyone' || !household?.cards.some((c) => c.profileId === selectedId);
  const watchNotes =
    activeCard && result
      ? triggerNotes(
          possibleTriggers(reactions.filter((r) => r.profileId === activeCard.profileId)),
          `${result.product.name} ${result.product.ingredients ?? ''}`,
        )
      : [];
  // Display-only calories: adults only, never on a child's card, never in a verdict.
  const calorieLine = result?.product.food
    ? caloriesLine(result.product.food, {
        everyone: showingEveryone,
        anyAdult: profiles.some((p) => p.data.ageBand === 'adult'),
        shownIsAdult: profiles.find((p) => p.id === selectedId)?.data.ageBand === 'adult',
      })
    : null;

  const shareInput: ShareInput | null =
    result && household
      ? {
          productName: result.product.name,
          brand: result.product.brand,
          barcode: result.product.barcode,
          statuses: household.cards.map((c) => ({ label: c.label, status: c.verdict.status })),
          reasonCode: 'code' in household.strictest ? ((household.strictest as { code?: string }).code ?? null) : null,
          reasonText: household.strictest.reason,
          swap: swaps?.candidates[0] ? { name: swaps.candidates[0].name, statuses: swaps.candidates[0].verdicts } : null,
          origin: window.location.origin,
        }
      : null;

  return (
    <section>
      <div className="card">
        <div className="section-head">
          <h2>Scan</h2>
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
            <button
              type="button"
              onClick={() => {
                unlockSpeech();
                void startCamera();
              }}
              disabled={busy}
            >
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
              if (e.key === 'Enter') {
                unlockSpeech();
                void lookup(typed);
              }
            }}
          />
          <button
            type="button"
            className="secondary"
            onClick={() => {
              unlockSpeech();
              void lookup(typed);
            }}
            disabled={busy}
          >
            Go
          </button>
        </div>

        <div className="inline-row">
          <button
            type="button"
            className="secondary"
            onClick={() => {
              unlockSpeech();
              setLabelMode(true);
            }}
            disabled={busy}
          >
            Photograph the label
          </button>
        </div>

        {busy && <Sparkle size={72} label="Looking up…" />}
        {error && (
          <p className="error" role="alert">
            {error}
            {lastCode && (
              <>
                {' '}
                <button type="button" className="link-btn inline-link" onClick={() => void lookup(lastCode)}>
                  Try again
                </button>
              </>
            )}
          </p>
        )}
        {notFound && (
          <p className="hint" role="status">
            We don't know this barcode yet.{' '}
            <button type="button" className="link-btn inline-link" onClick={() => setLabelMode(true)}>
              Photograph the label
            </button>
          </p>
        )}
      </div>

      {result && (
        <article className="card result-card">
          {household && <Burst key={resultSeq} statuses={household.cards.map((c) => c.verdict.status)} />}
          <p className="hint product-line">
            {result.product.name}
            {result.product.brand ? ` · ${result.product.brand}` : ''}
          </p>

          {!result.gate.unlocked ? (
            <div className="verdict-box locked-box">
              <p className="verdict-reason">Buy a scan pack to see the verdict for this product.</p>
              <p className="hint">Red results are always shown free — this one is not red.</p>
              <div className="inline-row">
                <button type="button" onClick={onBuyCredits}>
                  Buy a pack
                </button>
              </div>
              <p className="hint">{result.gate.balance} credits left</p>
            </div>
          ) : household && verdict && activeCard ? (
            <>
              <div className="section-head">
                <h2 className={`headline status-${household.strictest.status} verdict-reveal`} role="status" aria-live="polite">
                  <span className="status-icon">
                    <StatusIcon status={household.strictest.status} />
                    {household.headline}
                  </span>
                </h2>
                <button
                  type="button"
                  className="voice-btn"
                  aria-label="Share this result"
                  onClick={() => setShowShare(true)}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="18" cy="5" r="3" />
                    <circle cx="6" cy="12" r="3" />
                    <circle cx="18" cy="19" r="3" />
                    <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
                  </svg>
                </button>
              </div>

              <div className="chips" role="group" aria-label="Verdict per person">
                {household.cards.map((c, i) => (
                  <button
                    key={c.profileId}
                    type="button"
                    className={`chip-btn person-chip chip-in${!showingEveryone && selectedId === c.profileId ? ' selected' : ''}`}
                    style={{ animationDelay: `${i * 30}ms` }}
                    onClick={() => onSelect(!showingEveryone && selectedId === c.profileId ? 'everyone' : c.profileId)}
                  >
                    <span className={`dot status-bg-${c.verdict.status}`} aria-hidden="true" />
                    {c.label}
                  </button>
                ))}
              </div>

              <div className={`verdict-box status-border-${verdict.status} verdict-reveal`}>
                <p className="verdict-for">
                  {showingEveryone ? `Strictest: ${activeCard.label}` : activeCard.label} —{' '}
                  <strong className={`status-${verdict.status} status-icon`}>
                    <StatusIcon status={verdict.status} />
                    {verdict.status.replace('_', ' ')}
                  </strong>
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

              {'nutrients' in verdict && (verdict as FoodVerdict).nutrients.length > 0 && (
                <div className="nutrient-table">
                  <p className="field-label">Nutrient bands (per 100)</p>
                  <ul className="plain-list">
                    {(verdict as FoodVerdict).nutrients.map((r: NutrientReading) => (
                      <li key={r.nutrient} className="nutrient-row">
                        <span>{NUTRIENT_NAMES[r.nutrient] ?? r.nutrient}</span>
                        <span>{r.value} g</span>
                        <span className={`band status-bg-${r.band}`}>{r.band}</span>
                      </li>
                    ))}
                  </ul>
                  {calorieLine && <p className="hint">{calorieLine}</p>}
                </div>
              )}

              {result.product.kind === 'food' &&
                (household.strictest.status === 'red' || household.strictest.status === 'amber') &&
                (swapsLoading || swaps?.retryLater || (swaps && swaps.candidates.length > 0)) && (
                  <div className="swaps-card">
                    <p className="field-label">Better for everyone</p>
                    {swapsLoading && <Sparkle size={64} label="Finding swaps" />}
                    {!swapsLoading && swaps?.retryLater && <p className="hint">Swaps will appear next time</p>}
                    {!swapsLoading && swaps && swaps.candidates.length > 0 && (
                      <>
                        <ul className="plain-list">
                          {swaps.candidates.slice(0, 3).map((c) => (
                            <li key={c.barcode}>
                              <button type="button" className="swap-row-btn" onClick={() => setCompare(c)}>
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
                        <p className="hint">
                          Nobody gets red, and nobody is worse off than with {result.product.name}.
                        </p>
                      </>
                    )}
                  </div>
                )}

              {shareInput && (
                <div className="inline-row">
                  <button type="button" className="secondary" onClick={() => setShowShare(true)}>
                    Share on WhatsApp
                  </button>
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

              <p className="hint credits-line">
                {GATE_LINE[result.gate.reason] ?? ''} · {result.gate.balance} credits left
              </p>
            </>
          ) : (
            <p className="hint">Add a profile on the Profiles tab to see a household verdict.</p>
          )}
        </article>
      )}

      {result?.gate.unlocked && household && (
        <>
          <VoiceBar key={resultSeq} text={`${household.headline}. ${household.strictest.reason}`} />
          <div className="voice-spacer" aria-hidden="true" />
        </>
      )}

      {shareInput && <ShareSheet open={showShare} onClose={() => setShowShare(false)} input={shareInput} />}
    </section>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FoodVerdict, FoodProduct, NutrientReading, VerdictStatus } from '../../shared/foodVerdict';
import type { CosmeticVerdict } from '../../shared/cosmeticsVerdict';
import { STRICTNESS, type HouseholdView } from '../../shared/household';
import type { RankedSwap } from '../../shared/swaps';
import { caloriesLine } from '../../shared/calories';
import { possibleTriggers, splitLabelIngredients, triggerNotes, type ReactionRecord } from '../../shared/reactions';
import type { ProductSource } from '../../shared/product';
import type { ProfileRow } from '../lib/profiles';
import type { ReactionDraft } from '../lib/reactions';
import { api } from '../lib/supabase';
import { readBarcodeFromImage } from '../lib/barcode';
import LabelScan from './LabelScan';
import StatusIcon from './StatusIcon';
import Sparkle from './Sparkle';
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

interface SwapItem extends RankedSwap {
  headline: string;
  statuses: { label: string; status: VerdictStatus }[];
}

interface SwapList {
  candidates: SwapItem[];
  blocked?: boolean;
  reason?: string;
}

const SPEAK_KEY = 'healthiyo.speak';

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

function speakHeadline(text: string) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-GB';
  window.speechSynthesis.speak(utterance);
}

export default function Scan({ profiles, reactions, selectedId, onSelect, onFlagReaction, onCredits, onBuyCredits }: Props) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [lastCode, setLastCode] = useState('');
  const [resultSeq, setResultSeq] = useState(0);
  const [swaps, setSwaps] = useState<SwapList | null>(null);
  const [swapsBusy, setSwapsBusy] = useState(false);
  const [swapsError, setSwapsError] = useState('');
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
        setSwapsError('');
        setTyped('');
        onCredits(body.gate.balance);
        if (body.gate.unlocked && body.household) {
          window.dispatchEvent(new CustomEvent('healthiyo:verdict'));
          if (speakOn) {
            speakHeadline(`${body.household.headline}. ${body.household.strictest.reason}`);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [onCredits, speakOn],
  );

  const loadSwaps = useCallback(async () => {
    if (!result) return;
    setSwapsBusy(true);
    setSwapsError('');
    try {
      const res = await api(`/api/swaps/${result.product.barcode}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Swaps failed (${res.status})`);
      }
      setSwaps((await res.json()) as SwapList);
    } catch (err) {
      setSwapsError(err instanceof Error ? err.message : String(err));
    } finally {
      setSwapsBusy(false);
    }
  }, [result]);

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
              <h2 className={`headline status-${household.strictest.status} verdict-reveal`} role="status" aria-live="polite">
                <span className="status-icon">
                  <StatusIcon status={household.strictest.status} />
                  {household.headline}
                </span>
              </h2>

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

              {household.strictest.status !== 'green' && (
                <div className="inline-row">
                  <button type="button" className="secondary" onClick={() => void loadSwaps()} disabled={swapsBusy}>
                    {swapsBusy ? 'Finding swaps…' : 'Find swaps'}
                  </button>
                </div>
              )}
              {swapsBusy && <Sparkle size={72} label="Finding swaps" />}
              {swapsError && <p className="error" role="alert">{swapsError}</p>}
              {swaps?.blocked && <p className="hint">Swaps are blocked until the allergen panel is verified.</p>}
              {swaps && !swaps.blocked && swaps.candidates.length === 0 && (
                <p className="hint">No better options found in this category.</p>
              )}
              {swaps && swaps.candidates.length > 0 && (
                <div>
                  <p className="field-label">Swaps for your household</p>
                  <ul className="plain-list">
                    {swaps.candidates.map((c) => {
                      const worst = c.statuses.reduce(
                        (w, s) => (STRICTNESS[s.status] < STRICTNESS[w] ? s.status : w),
                        c.statuses[0].status,
                      );
                      return (
                        <li key={c.barcode} className={`sub-box status-border-${worst}`}>
                          <div className="section-head">
                            <p className="product-line">
                              <strong>{c.name}</strong>
                              {c.brand && <span className="hint"> · {c.brand}</span>}
                            </p>
                            {c.sponsored && <span className="pill">Sponsored</span>}
                          </div>
                          <p className={`verdict-reason status-${worst}`}>
                            <span className="status-icon">
                              <StatusIcon status={worst} />
                              {c.headline}
                            </span>
                          </p>
                          <div className="chips" role="group" aria-label="Verdict per person">
                            {c.statuses.map((s) => (
                              <span key={s.label} className="chip-btn person-chip">
                                <span className={`dot status-bg-${s.status}`} aria-hidden="true" />
                                {s.label}
                              </span>
                            ))}
                          </div>
                          <div className="inline-row">
                            <button type="button" className="secondary" onClick={() => void lookup(c.barcode)}>
                              Scan this
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="hint">Scanning a swap uses 1 credit · red results are always free.</p>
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
    </section>
  );
}

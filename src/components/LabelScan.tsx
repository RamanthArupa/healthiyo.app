import { useState } from 'react';
import { caloriesLine } from '../../shared/calories';
import type { ProfileRow } from '../lib/profiles';
import { callLabelRead, type LabelApiResponse, type LabelResponse } from '../lib/label';
import { shrinkImage } from '../lib/image';
import { readBarcodeFromImage } from '../lib/barcode';
import Sparkle from './Sparkle';
import PhotoPickerSheet from './PhotoPickerSheet';
import VoiceBar from './VoiceBar';
import ShareSheet from './ShareSheet';
import SwapsCard from './SwapsCard';
import SwapCompare from './SwapCompare';
import type { ShareInput } from '../../shared/share';
import type { SwapItem } from '../lib/swaps';

type Phase = 'idle' | 'reading' | 'checking' | 'verdicts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Props {
  profiles: ProfileRow[];
  selectedId: string;
  onSelect: (id: string) => void;
  onCredits: (balance: number) => void;
  onBuyCredits: () => void;
  /** Barcode from the scan that sent us here: prefilled so the same-product-this-hour rule uses it. */
  initialBarcode?: string | null;
  onClose: () => void;
}

type SlotKind = 'nutrition' | 'ingredients' | 'barcode';

const SLOTS: { kind: SlotKind; label: string }[] = [
  { kind: 'nutrition', label: 'Nutrition panel' },
  { kind: 'ingredients', label: 'Ingredients' },
  { kind: 'barcode', label: 'Barcode' },
];

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
}

function formatCost(c: number | null): string {
  return c === null ? '—' : `$${c.toFixed(5)}`;
}

export default function LabelScan({ profiles, selectedId, onSelect, onCredits, onBuyCredits, initialBarcode, onClose }: Props) {
  const [photos, setPhotos] = useState<Partial<Record<SlotKind, string>>>({});
  const [barcode, setBarcode] = useState(initialBarcode ?? '');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [result, setResult] = useState<LabelApiResponse | null>(null);
  const [pickerFor, setPickerFor] = useState<SlotKind | null>(null);
  const [bestSwap, setBestSwap] = useState<SwapItem | null>(null);
  const [compare, setCompare] = useState<SwapItem | null>(null);
  const [showShare, setShowShare] = useState(false);

  const onPhoto = async (kind: SlotKind, file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      // Canvas re-encode also turns HEIC into JPEG; size limits still apply.
      const dataUrl = await shrinkImage(file);
      setPhotos((p) => ({ ...p, [kind]: dataUrl }));
      if (kind === 'barcode') {
        const blob = await (await fetch(dataUrl)).blob();
        const code = await readBarcodeFromImage(blob).catch(() => null);
        if (code) setBarcode(code);
      }
    } catch {
      setError('Could not read that photo.');
    }
  };

  const readLabel = async () => {
    const images = SLOTS.filter((s) => photos[s.kind]).map((s) => ({ kind: s.kind, dataUrl: photos[s.kind] as string }));
    if (images.length === 0) {
      setError('Add at least one photo.');
      return;
    }
    const code = barcode.replace(/\D/g, '');
    setBusy(true);
    setPhase('reading');
    setError('');
    try {
      const res = await callLabelRead(images, /^\d{8,14}$/.test(code) ? code : null);
      if (!('locked' in res) && res.escalated) {
        setPhase('checking');
        await wait(600);
        setPhase('verdicts');
        await wait(600);
      }
      setResult(res);
      if (res.gate) onCredits(res.gate.balance);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setPhase('idle');
    }
  };

  const unlocked = result && !('locked' in result) ? (result as LabelResponse) : null;
  const view = unlocked?.household ?? null;
  const activeCard = view
    ? (view.cards.find((c) => c.profileId === selectedId) ?? view.cards.find((c) => c.profileId === view.strictestProfileId)!)
    : null;
  const showingEveryone = selectedId === 'everyone' || !view?.cards.some((c) => c.profileId === selectedId);
  // Display-only calories: adults only, never on a child's card, never in a verdict.
  const calorieLine =
    unlocked && view && activeCard
      ? caloriesLine(unlocked.food, {
          everyone: showingEveryone,
          anyAdult: profiles.some((p) => p.data.ageBand === 'adult'),
          shownIsAdult: profiles.find((p) => p.id === selectedId)?.data.ageBand === 'adult',
        })
      : null;

  const barcodeDigits = barcode.replace(/\D/g, '');
  const validBarcode = /^\d{8,14}$/.test(barcodeDigits) ? barcodeDigits : null;

  if (compare && unlocked && view && validBarcode) {
    return (
      <SwapCompare
        originalBarcode={validBarcode}
        originalName={unlocked.food.name}
        originalStatuses={view.cards.map((c) => ({ label: c.label, status: c.verdict.status }))}
        originalNutrients={unlocked.food.nutrients}
        swap={compare}
        onBack={() => setCompare(null)}
      />
    );
  }

  const shareInput: ShareInput | null =
    unlocked && view && validBarcode
      ? {
          productName: unlocked.food.name,
          brand: typeof unlocked.kept.brand === 'string' ? unlocked.kept.brand : null,
          barcode: validBarcode,
          statuses: view.cards.map((c) => ({ label: c.label, status: c.verdict.status })),
          reasonCode: 'code' in view.strictest ? ((view.strictest as { code?: string }).code ?? null) : null,
          reasonText: view.strictest.reason,
          swap: bestSwap ? { name: bestSwap.name, statuses: bestSwap.verdicts } : null,
          origin: window.location.origin,
        }
      : null;

  return (
    <div className="sheet label-sheet">
      <div className="onb-top-row">
        <button type="button" className="back-btn" aria-label="Back" onClick={onClose}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <span className="step-count">Photograph the label</span>
      </div>

      {!result && (
        <>
          <h1 className="label-title">Read the label</h1>
          <p className="hint label-lead">Take up to 3 photos. Each is shrunk to 1280 px before it leaves your phone.</p>

          {SLOTS.map((slot) => (
            <div key={slot.kind} className={`label-slot${photos[slot.kind] ? ' has-photo' : ''}`}>
              {photos[slot.kind] ? (
                <>
                  <img className="label-thumb" src={photos[slot.kind]} alt={slot.label} />
                  <div className="label-slot-main">
                    <p className="label-slot-name">{slot.label}</p>
                    <div className="inline-row">
                      <button type="button" className="secondary" onClick={() => setPickerFor(slot.kind)}>
                        Retake
                      </button>
                      <button
                        type="button"
                        className="link-btn danger"
                        onClick={() => setPhotos((p) => ({ ...p, [slot.kind]: undefined }))}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <button type="button" className="label-slot-empty" onClick={() => setPickerFor(slot.kind)}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                    <circle cx="12" cy="13" r="3.5" />
                  </svg>
                  <span className="label-slot-name">{slot.label}</span>
                  <span className="hint">Take or choose a photo</span>
                </button>
              )}
            </div>
          ))}

          <label className="field-label" htmlFor="label-barcode">
            Barcode number (optional, for database check)
          </label>
          <input
            id="label-barcode"
            inputMode="numeric"
            value={barcode}
            placeholder="e.g. 3017620422003"
            onChange={(e) => setBarcode(e.target.value)}
          />

          {error && <p className="error" role="alert">{error}</p>}

          {busy && (
            <Sparkle
              label={phase === 'checking' ? 'Double-checking' : phase === 'verdicts' ? 'Working out verdicts' : 'Reading label'}
            />
          )}

          <div className="voice-spacer" aria-hidden="true" />
          <div className="label-cta">
            <button type="button" className="scan-primary" onClick={() => void readLabel()} disabled={busy || !photos.ingredients}>
              {busy ? 'Reading…' : 'Read label'}
            </button>
          </div>
        </>
      )}

      <PhotoPickerSheet
        open={pickerFor !== null}
        onClose={() => setPickerFor(null)}
        onFile={(f) => {
          if (pickerFor) void onPhoto(pickerFor, f);
        }}
      />

      {result && 'locked' in result && (
        <>
          <h2>{result.name ?? 'Label photo'}</h2>
          <div className="verdict-box locked-box">
            <p className="verdict-reason">
              {result.reason === 'no_credits'
                ? 'A label photo needs at least 1 credit. Buy a scan pack to read labels.'
                : 'Buy a scan pack to see the verdict for this product.'}
            </p>
            {result.reason !== 'no_credits' && (
              <p className="hint">Red results are always shown free — this one is not red.</p>
            )}
            <div className="inline-row">
              <button type="button" onClick={onBuyCredits}>
                Buy a pack
              </button>
            </div>
            {result.gate && <p className="hint">{result.gate.balance} credits left</p>}
          </div>
          <div className="nav-row">
            <button type="button" className="secondary" onClick={() => setResult(null)}>
              Read another label
            </button>
            <button type="button" onClick={onClose}>
              Done
            </button>
          </div>
        </>
      )}

      {unlocked && (
        <>
          {unlocked.comparison?.mismatch && (
            <div className="routing-box routing-see_doctor" role="alert">
              <strong>{unlocked.comparison.verdictHeld ? 'Verdict held — mismatch' : 'Mismatch with the database'}</strong>
              <p>{unlocked.comparison.differences.join('; ')}. The pack wins.</p>
            </div>
          )}

          {view && activeCard && (
            <div className="card result-card">
              <div className="section-head">
                <h2 className={`headline status-${view.strictest.status}`} role="status" aria-live="polite">
                  <span className="status-icon">{view.headline}</span>
                </h2>
                {shareInput && (
                  <button type="button" className="voice-btn" aria-label="Share this result" onClick={() => setShowShare(true)}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="18" cy="5" r="3" />
                      <circle cx="6" cy="12" r="3" />
                      <circle cx="18" cy="19" r="3" />
                      <path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
                    </svg>
                  </button>
                )}
              </div>
              <p className="hint product-line">
                <span className="pill pill-muted source-tag">From label photo</span>
              </p>
              <div className="chips" role="group" aria-label="Verdict per person">
                {view.cards.map((c) => (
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
              <div className={`verdict-box status-border-${activeCard.verdict.status}`}>
                <p className="verdict-for">
                  {showingEveryone ? `Strictest: ${activeCard.label}` : activeCard.label} —{' '}
                  <strong className={`status-${activeCard.verdict.status}`}>{activeCard.verdict.status.replace('_', ' ')}</strong>
                </p>
                <p className="verdict-reason">{activeCard.verdict.reason}</p>
                {activeCard.verdict.saltWorking && (
                  <p className="hint">Salt working: {activeCard.verdict.saltWorking}</p>
                )}
                {activeCard.verdict.allergenWarning && (
                  <p className="warning-line">Allergen warning: {activeCard.verdict.allergenWarning}</p>
                )}
                {unlocked.foldedOrHidden && (
                  <p className="hint">The label was folded or partly hidden, so allergens can't be verified.</p>
                )}
              </div>
              {activeCard.verdict.nutrients.length > 0 && (
                <ul className="plain-list">
                  {activeCard.verdict.nutrients.map((r) => (
                    <li key={r.nutrient} className="nutrient-row">
                      <span>{r.nutrient}</span>
                      <span>{r.value} g</span>
                      <span className={`band status-bg-${r.band}`}>{r.band}</span>
                    </li>
                  ))}
                </ul>
              )}
              {calorieLine && <p className="hint">{calorieLine}</p>}
              {shareInput && (
                <div className="inline-row">
                  <button type="button" className="secondary" onClick={() => setShowShare(true)}>
                    Share on WhatsApp
                  </button>
                </div>
              )}
              <p className="hint credits-line">
                {unlocked.gate.reason === 'already_paid'
                  ? 'Free — same product scanned again this hour'
                  : unlocked.gate.reason === 'paid'
                    ? '1 credit used'
                    : unlocked.gate.reason === 'free_red'
                      ? 'Free — red results are never hidden'
                      : ''}{' '}
                · {unlocked.gate.balance} credits left
              </p>
            </div>
          )}
          {profiles.length === 0 && (
            <p className="hint">Add a profile on the Profiles tab to see a household verdict.</p>
          )}

          <div className="card">
            <h3>Confidence table</h3>
            <table className="confidence-table">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Read</th>
                  <th>Confidence</th>
                </tr>
              </thead>
              <tbody>
                {unlocked.fields.map((f) => (
                  <tr key={f.key} className={f.dropped ? 'row-dropped' : ''}>
                    <td>{f.label}</td>
                    <td>{f.kept ? formatValue(f.value) : f.dropped ? `${formatValue(f.value)} (dropped)` : '—'}</td>
                    <td>{f.confidence > 0 || f.value !== null ? `${Math.round(f.confidence * 100)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint">Fields below 70% after the merge are dropped, never guessed.</p>
          </div>

          <div className="card">
            <h3>How it was routed</h3>
            <p className="hint">
              {unlocked.escalated
                ? 'Escalated: a field was below 70% or the label was folded or hidden.'
                : 'No escalation: every field read was confident.'}
            </p>
            <ul className="plain-list">
              {unlocked.calls.map((c, i) => (
                <li key={i} className="call-row">
                  <div>
                    <strong>{c.served ?? c.model}</strong>
                    <span className="hint"> ({c.kind === 'label_escalate' ? 'escalate' : 'first pass'} · requested {c.model})</span>
                  </div>
                  <div className="hint">
                    {c.promptTokens ?? '—'} in / {c.completionTokens ?? '—'} out · {formatCost(c.costUsd)} · {c.latencyMs} ms
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="nav-row">
            <button
              type="button"
              className="secondary"
              onClick={() => setResult(null)}
            >
              Read another label
            </button>
            <button type="button" onClick={onClose}>
              Done
            </button>
          </div>

          {view && (
            <>
              {unlocked.food && (
                <SwapsCard
                  barcode={validBarcode ?? ''}
                  productName={unlocked.food.name}
                  strictestStatus={view.strictest.status}
                  onPick={setCompare}
                  onBestSwap={setBestSwap}
                />
              )}
              <VoiceBar key={unlocked.scanId} text={`${view.headline}. ${view.strictest.reason}`} />
              <div className="voice-spacer" aria-hidden="true" />
            </>
          )}
          {shareInput && <ShareSheet open={showShare} onClose={() => setShowShare(false)} input={shareInput} />}
        </>
      )}
    </div>
  );
}

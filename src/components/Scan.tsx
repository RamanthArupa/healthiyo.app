import { isAdult } from '../../shared/profile';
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
import { readRawCodeFromImage } from '../lib/barcode';
import { nextCamera, pickCamera, type CameraInfo } from '../lib/camera';
import { shrinkImage } from '../lib/image';
import DemoMenuCard from './DemoMenuCard';
import BackButton from './BackButton';
import { useBackLayer, useSwipeDown } from '../lib/useBackLayer';
import { demoVisibleNow, hideDemoForSession, markDemoDone } from '../lib/demo';
import { type SwapItem } from '../lib/swaps';
import type { ShareInput } from '../../shared/share';
import ShareSheet from './ShareSheet';
import SwapsCard from './SwapsCard';
import { isBarcodeText, looksLikeUrl, menuSlugFromQr } from '../lib/qr';
import { fallbackAfterPhoto, fallbackAfterVerdict } from '../lib/scanFlow';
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
  /** Opens an event menu inside the app when a menu QR is scanned. */
  onOpenMenu?: (slug: string) => void;
  /** False while another tab is showing: the camera stops. */
  active?: boolean;
  /** Tapping Scan with no profiles yet: open the onboarding overlay. */
  onNoProfiles?: () => void;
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

const CAMERA_KEY = 'healthiyo.camera';
const CAMERA_UNAVAIL_KEY = 'healthiyo.camera.unavailable';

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

interface FallbackState {
  detail: string;
  barcode: string | null;
  retry: () => void;
}

const NO_FIND_SECONDS = 12;

export default function Scan({ profiles, reactions, selectedId, onSelect, onFlagReaction, onCredits, onBuyCredits, initialCode, onInitialDone, onOpenMenu, active, onNoProfiles }: Props) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [lastCode, setLastCode] = useState('');
  const [resultSeq, setResultSeq] = useState(0);
  const [bestSwap, setBestSwap] = useState<SwapItem | null>(null);
  const [compare, setCompare] = useState<SwapItem | null>(null);
  const [showShare, setShowShare] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [labelMode, setLabelMode] = useState(false);
  const [labelBarcode, setLabelBarcode] = useState<string | null>(null);
  const [entryOpen, setEntryOpen] = useState(false);
  const [fallback, setFallback] = useState<FallbackState | null>(null);
  const [demoShown, setDemoShown] = useState(() => demoVisibleNow());
  const [demoCollapsing, setDemoCollapsing] = useState(false);
  const noFindTimerRef = useRef<number | null>(null);

  /** Hides the Try demo card for the session (or for good when done = true), with a 180 ms collapse. */
  const hideDemo = useCallback((done = false) => {
    if (done) markDemoDone();
    else hideDemoForSession();
    setDemoCollapsing((collapsing) => {
      if (collapsing) return collapsing;
      window.setTimeout(() => {
        setDemoShown(false);
        setDemoCollapsing(false);
      }, 180);
      return true;
    });
  }, []);

  // Other screens hide the demo card (tab switch, profile pill) via a window event.
  useEffect(() => {
    const onHide = () => hideDemo(false);
    window.addEventListener('healthiyo:demo-hide', onHide);
    return () => window.removeEventListener('healthiyo:demo-hide', onHide);
  }, [hideDemo]);

  const openLabel = (barcode: string | null = null) => {
    setLabelBarcode(barcode);
    setFallback(null);
    setLabelMode(true);
  };

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectorRef = useRef<{ detect(src: CanvasImageSource): Promise<{ rawValue?: string }[]> } | null | undefined>(undefined);
  const decodeBusyRef = useRef(false);
  const captureRef = useRef<() => Promise<void>>(async () => {});
  const cameraRef = useRef<{ deviceId: string | null; track: MediaStreamTrack | null }>({ deviceId: null, track: null });
  const [cameras, setCameras] = useState<CameraInfo[]>([]);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [frameReady, setFrameReady] = useState(false);
  const [streamSeq, setStreamSeq] = useState(0);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [cameraUnavailable, setCameraUnavailable] = useState(() => {
    try {
      return window.sessionStorage.getItem(CAMERA_UNAVAIL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const markCameraUnavailable = useCallback((unavailable: boolean) => {
    setCameraUnavailable(unavailable);
    try {
      if (unavailable) window.sessionStorage.setItem(CAMERA_UNAVAIL_KEY, '1');
      else window.sessionStorage.removeItem(CAMERA_UNAVAIL_KEY);
    } catch {
      // storage unavailable
    }
  }, []);
  const pickFromGallery = () => {
    if (galleryRef.current) {
      galleryRef.current.value = '';
      galleryRef.current.click();
    }
  };

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (noFindTimerRef.current !== null) {
      window.clearTimeout(noFindTimerRef.current);
      noFindTimerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    cameraRef.current.track = null;
    setCameraOn(false);
    setFrameReady(false);
    setTorchOn(false);
    setTorchSupported(false);
    setFallback(null);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  // The camera stops whenever another tab is showing.
  useEffect(() => {
    if (active === false) stopCamera();
  }, [active, stopCamera]);

  // Back-navigation layers: camera, result, fallback card, swap compare, label scan, entry sheet.
  const closeResult = useCallback(() => {
    setResult(null);
    setFallback(null);
    setBestSwap(null);
    setCompare(null);
  }, []);
  const closeCamera = useBackLayer({ id: 'scan-camera', kind: 'screen', active: cameraOn, onClose: stopCamera });
  const closeResultLayer = useBackLayer({ id: 'scan-result', kind: 'screen', active: !!result, onClose: closeResult });
  const closeFallback = useBackLayer({ id: 'scan-fallback', kind: 'dialog', active: !!fallback, onClose: () => setFallback(null) });
  const closeCompare = useBackLayer({ id: 'swap-compare', kind: 'screen', active: !!compare, onClose: () => setCompare(null) });
  const closeLabel = useBackLayer({ id: 'label-scan', kind: 'screen', active: labelMode, onClose: () => setLabelMode(false) });
  const closeEntry = useBackLayer({ id: 'scan-entry-sheet', kind: 'sheet', active: entryOpen, onClose: () => setEntryOpen(false) });
  const entrySwipe = useSwipeDown(closeEntry);

  // Stop every track when the tab is hidden.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) stopCamera();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [stopCamera]);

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
      setFallback(null);
      setLastCode(code);
      try {
        const res = await api('/api/scan', {
          method: 'POST',
          body: JSON.stringify({ barcode: code }),
        });
        if (res.status === 404) {
          setResult(null);
          setFallback({ detail: "We don't know this product yet", barcode: code, retry: () => void lookup(code) });
          return;
        }
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `Scan failed (${res.status})`);
        }
        const body = (await res.json()) as ScanResult;
        setResult(body);
        setResultSeq((n) => n + 1);
        setBestSwap(null);
        setCompare(null);
        setTyped('');
        onCredits(body.gate.balance);
        if (body.gate.unlocked && body.household) {
          window.dispatchEvent(new CustomEvent('healthiyo:verdict'));
          hideDemo(true);
          const statuses = body.household.cards.map((c) => c.verdict.status);
          if (fallbackAfterVerdict(statuses)) {
            setFallback({
              detail: 'This product has no ingredient list we can trust',
              barcode: code,
              retry: () => void lookup(code),
            });
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onCredits, hideDemo],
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

  /**
   * Handles a decoded barcode or QR payload. Returns true when it was acted on
   * (a barcode lookup or a menu opened). A QR that is not this app's /m/<slug>
   * URL is refused and never opened or fetched.
   */
  const handleDecodedText = useCallback(
    (raw: string): boolean => {
      const text = raw.trim();
      if (!text) return false;
      if (isBarcodeText(text)) {
        navigator.vibrate?.(50);
        stopCamera();
        void lookup(text);
        return true;
      }
      const slug = menuSlugFromQr(text, window.location.origin);
      if (slug) {
        navigator.vibrate?.(50);
        stopCamera();
        onOpenMenu?.(slug);
        return true;
      }
      if (looksLikeUrl(text)) {
        setError("This QR code isn't a Healthiyo menu");
        return true; // refuse: never open or fetch it
      }
      return false;
    },
    [lookup, onOpenMenu, stopCamera],
  );

  // Attach the stream once the <video> actually exists (it only renders when cameraOn is true).
  useEffect(() => {
    if (!cameraOn) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;

    // Live camera with nothing found for 12 s: offer the label fallback over the viewfinder (camera keeps running).
    const armNoFind = () => {
      if (noFindTimerRef.current !== null) window.clearTimeout(noFindTimerRef.current);
      noFindTimerRef.current = window.setTimeout(() => {
        setFallback({
          detail: "We couldn't find a barcode or menu QR code",
          barcode: null,
          retry: armNoFind,
        });
      }, NO_FIND_SECONDS * 1000);
    };

    const startLoop = () => {
      if (video.videoWidth <= 0) return;
      setFrameReady(true);
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      timerRef.current = window.setInterval(() => void captureRef.current(), 250);
      armNoFind();
    };
    const onMeta = () => startLoop();
    if (video.readyState >= 1 && video.videoWidth > 0) startLoop();
    else video.addEventListener('loadedmetadata', onMeta, { once: true });
    void video.play().catch(() => {});
    return () => {
      video.removeEventListener('loadedmetadata', onMeta);
      if (noFindTimerRef.current !== null) {
        window.clearTimeout(noFindTimerRef.current);
        noFindTimerRef.current = null;
      }
    };
  }, [cameraOn, streamSeq]);

  const captureFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || busyRef.current || decodeBusyRef.current) return;
    decodeBusyRef.current = true;
    try {
      if (!canvasRef.current) canvasRef.current = document.createElement('canvas');
      const canvas = canvasRef.current;
      const scale = Math.min(1, 800 / Math.max(video.videoWidth, 1));
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      let raw: string | null = null;
      if (detectorRef.current === undefined) {
        const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(s: CanvasImageSource): Promise<{ rawValue?: string }[]> } }).BarcodeDetector;
        try {
          detectorRef.current = BD ? new BD({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code'] }) : null;
        } catch {
          detectorRef.current = null;
        }
      }
      if (detectorRef.current) {
        const results = await detectorRef.current.detect(canvas).catch(() => []);
        raw = results[0]?.rawValue ?? null;
      } else {
        raw = await readRawCodeFromImage(ctx.getImageData(0, 0, canvas.width, canvas.height));
      }

      if (raw) handleDecodedText(raw);
    } catch {
      // keep scanning
    } finally {
      decodeBusyRef.current = false;
    }
  }, [handleDecodedText]);
  captureRef.current = captureFrame;

  const listCameras = useCallback(async (): Promise<CameraInfo[]> => {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const list = devices.map((d) => ({ deviceId: d.deviceId, label: d.label }));
      setCameras(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const openCamera = useCallback(async (deviceId: string | null): Promise<boolean> => {
    setError('');
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    let stream: MediaStream;
    try {
      const video: MediaTrackConstraints = {
        ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      };
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    } catch (err) {
      const name = (err as { name?: string })?.name ?? '';
      if (deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) {
        // The remembered camera is gone: fall back to facingMode.
        return openCamera(null);
      }
      setCameraOn(false);
      setFrameReady(false);
      // Permission denied, missing or busy camera: remember for the session and offer the gallery.
      markCameraUnavailable(true);
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setError('Camera is blocked. Allow camera access for this site in your browser settings, then try again — or type the barcode below.');
      } else {
        setError('Camera is busy or missing. Close other camera apps, or use a photo instead.');
      }
      return false;
    }

    streamRef.current = stream;
    const track = stream.getVideoTracks()[0] ?? null;
    cameraRef.current.track = track;
    if (track) {
      // Continuous autofocus where the device supports it.
      try {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
      } catch {
        // not supported
      }
      const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
      setTorchSupported(Boolean(caps.torch));
      setTorchOn(false);
      const settings = track.getSettings?.() as { deviceId?: string } | undefined;
      cameraRef.current.deviceId = settings?.deviceId ?? deviceId ?? null;
      if (cameraRef.current.deviceId) localStorage.setItem(CAMERA_KEY, cameraRef.current.deviceId);
    }
    setFrameReady(false);
    setCameraOn(true);
    setStreamSeq((n) => n + 1);
    void listCameras();
    return true;
  }, [listCameras, markCameraUnavailable]);

  const startCamera = async () => {
    unlockSpeech();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      markCameraUnavailable(true);
      setError("Camera isn't available, so choose a photo of the barcode or QR code.");
      return;
    }
    const remembered = localStorage.getItem(CAMERA_KEY);
    const ok = await openCamera(remembered);
    if (!ok) return;
    if (!remembered) {
      // After permission: prefer the main back camera over ultra-wide/macro/tele.
      const list = await listCameras();
      const preferred = pickCamera(list, null);
      if (preferred && preferred !== cameraRef.current.deviceId) await openCamera(preferred);
    }
  };

  const switchCamera = async () => {
    const list = cameras.length > 0 ? cameras : await listCameras();
    const next = nextCamera(list, cameraRef.current.deviceId);
    if (next) await openCamera(next);
  };

  const toggleTorch = async () => {
    const track = cameraRef.current.track;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      // torch refused
    }
  };

  const onPickedPhoto = async (file: File) => {
    unlockSpeech();
    setError('');
    setFallback(null);
    setBusy(true);
    try {
      // Re-encode through a canvas (also turns HEIC into JPEG) before decoding.
      const dataUrl = await shrinkImage(file);
      const blob = await (await fetch(dataUrl)).blob();
      const raw = await readRawCodeFromImage(blob);
      if (fallbackAfterPhoto(raw)) {
        setFallback({ detail: 'No barcode found in this photo', barcode: null, retry: () => pickFromGallery() });
        return;
      }
      const handled = handleDecodedText(raw as string);
      if (!handled) {
        setFallback({ detail: 'No barcode found in this photo', barcode: null, retry: () => pickFromGallery() });
      }
    } catch {
      setError('Could not read that photo.');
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
        initialBarcode={labelBarcode}
        onClose={closeLabel}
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
        onBack={closeCompare}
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
        anyAdult: profiles.some((p) => isAdult(p.data.ageBand)),
        shownIsAdult: (() => { const p = profiles.find((x) => x.id === selectedId); return p ? isAdult(p.data.ageBand) : false; })(),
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
          swap: bestSwap ? { name: bestSwap.name, statuses: bestSwap.verdicts } : null,
          origin: window.location.origin,
        }
      : null;

  return (
    <section>
      <div className="scan-head">
        <h1 className="scan-title">Scan</h1>
        <p className="scan-sub">Barcode or event menu QR</p>
      </div>

      {cameraOn ? (
        <div className="viewfinder">
          <video ref={videoRef} playsInline muted autoPlay className="viewfinder-video" />
          <BackButton onClick={closeCamera} className="vf-back" />
          <button type="button" className="vf-btn vf-close" aria-label="Close camera" onClick={closeCamera}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
          {cameras.length > 1 && (
            <button type="button" className="vf-btn vf-switch" aria-label="Switch camera" onClick={() => void switchCamera()}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                <path d="M9 13a3 3 0 0 1 5-2M15 13a3 3 0 0 1-5 2" />
              </svg>
            </button>
          )}
          {torchSupported && (
            <button
              type="button"
              className={`vf-btn vf-torch${torchOn ? ' on' : ''}`}
              aria-label={torchOn ? 'Turn torch off' : 'Turn torch on'}
              aria-pressed={torchOn}
              onClick={() => void toggleTorch()}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M13 3L5 14h6l-1 7 8-11h-6z" />
              </svg>
            </button>
          )}
          <div className="vf-guide" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
          {frameReady && <div className="vf-line" aria-hidden="true" />}
          {!frameReady && (
            <div className="vf-loading">
              <Sparkle size={72} label="Starting camera..." />
            </div>
          )}
          {fallback && (
            <div className="vf-fallback">
              <div className="fallback-card">
                <div className="fallback-head">
                  <BackButton onClick={closeFallback} />
                  <p className="fallback-title">Can't check this one from the barcode</p>
                </div>
                <p className="hint">{fallback.detail}</p>
                <button type="button" className="scan-primary" onClick={() => openLabel(fallback.barcode)}>
                  Read the label instead
                </button>
                <button
                  type="button"
                  className="scan-secondary"
                  onClick={() => {
                    closeFallback();
                    fallback.retry();
                  }}
                >
                  Try again
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="scan-actions">
          <button
            type="button"
            className="scan-primary"
            onClick={() => {
              unlockSpeech();
              hideDemo();
              if (profiles.length === 0) {
                onNoProfiles?.();
                return;
              }
              if (cameraUnavailable) pickFromGallery();
              else setEntryOpen(true);
            }}
            disabled={busy}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
            Scan
          </button>
          {profiles.length === 0 && (
            <p className="hint scan-helper">Add your family first, it takes a minute</p>
          )}
          {cameraUnavailable && (
            <div className="camera-unavailable-note">
              <p className="hint">Camera isn't available, so choose a photo of the barcode or QR code.</p>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  markCameraUnavailable(false);
                  void startCamera();
                }}
              >
                Try the camera again
              </button>
            </div>
          )}

          <div className="scan-divider" role="separator">
            <span>or type the number</span>
          </div>

          <div className="scan-typed">
            <input
              inputMode="numeric"
              placeholder="Barcode number"
              aria-label="Barcode number"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  unlockSpeech();
                  hideDemo();
                  void lookup(typed);
                }
              }}
            />
            <button
              type="button"
              className="scan-check"
              onClick={() => {
                unlockSpeech();
                hideDemo();
                void lookup(typed);
              }}
              disabled={busy}
            >
              Check
            </button>
          </div>

          <button
            type="button"
            className="scan-secondary scan-read-label"
            onClick={() => {
              unlockSpeech();
              hideDemo();
              openLabel(null);
            }}
            disabled={busy}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 5h16v14H4z" />
              <path d="M8 9h8M8 13h5" />
            </svg>
            Read the label
          </button>
          <p className="hint scan-helper">No barcode, or loose and homemade food</p>
        </div>
      )}

      {!result && !cameraOn && !busy && demoShown && (
        <div className={`demo-wrap${demoCollapsing ? ' demo-hiding' : ''}`}>
          <DemoMenuCard
            onOpen={() => {
              hideDemo(true);
              onOpenMenu?.('demomenu01');
            }}
          />
        </div>
      )}

      {busy && <Sparkle size={72} label="Looking up…" />}
      {error && (
        <p className="error" role="alert">
          {error}
          {lastCode && !fallback && (
            <>
              {' '}
              <button type="button" className="link-btn inline-link" onClick={() => void lookup(lastCode)}>
                Try again
              </button>
            </>
          )}
        </p>
      )}

      {fallback && !cameraOn && (
        <div className="card fallback-card">
          <div className="fallback-head">
            <BackButton onClick={closeFallback} />
            <p className="fallback-title">Can't check this one from the barcode</p>
          </div>
          <p className="hint">{fallback.detail}</p>
          <div className="inline-row">
            <button type="button" className="scan-primary" onClick={() => openLabel(fallback.barcode)}>
              Read the label instead
            </button>
            <button
              type="button"
              className="scan-secondary"
              onClick={() => {
                closeFallback();
                fallback.retry();
              }}
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {entryOpen && (
        <div className="install-backdrop" role="dialog" aria-modal="true" aria-label="Scan" onClick={closeEntry}>
          <section className="install-sheet entry-sheet" onClick={(e) => e.stopPropagation()} {...entrySwipe}>
            <div className="install-grabber" aria-hidden="true" />
            {!cameraUnavailable && (
              <button
                type="button"
                className="entry-row"
                onClick={() => {
                  closeEntry();
                  void startCamera();
                }}
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
                <span>
                  <strong>Use camera</strong>
                  <span className="hint">Point at a barcode or menu QR code</span>
                </span>
              </button>
            )}
            <button
              type="button"
              className="entry-row"
              onClick={() => {
                closeEntry();
                pickFromGallery();
              }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="M3 16l5-5 4 4 3-3 6 6" />
              </svg>
              <span>
                <strong>Choose from gallery</strong>
                <span className="hint">A photo of the barcode or menu QR code</span>
              </span>
            </button>
            <button type="button" className="ghost-btn" onClick={closeEntry}>
              Cancel
            </button>
          </section>
        </div>
      )}

      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void onPickedPhoto(file);
        }}
      />

      {result && (
        <article className="card result-card">
          {household && <Burst key={resultSeq} statuses={household.cards.map((c) => c.verdict.status)} />}
          <div className="result-head">
            <BackButton onClick={closeResultLayer} />
            <p className="hint product-line">
              {result.product.name}
              {result.product.brand ? ` · ${result.product.brand}` : ''}{' '}
              <span className="pill pill-muted source-tag">
                {result.product.source === 'label_photo' ? 'From label photo' : 'From barcode'}
              </span>
            </p>
          </div>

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

              {result.product.kind === 'food' && (
                <SwapsCard
                  barcode={result.product.barcode}
                  productName={result.product.name}
                  strictestStatus={household.strictest.status}
                  onPick={setCompare}
                  onBestSwap={setBestSwap}
                />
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

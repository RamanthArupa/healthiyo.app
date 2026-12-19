// Speech output (en-GB): one place for the voice bar and the iPhone unlock.
// Mute is saved in localStorage under the same key the old Read-aloud toggle used.

const MUTE_KEY = 'healthiyo.speak';
const VOICE_KEY = 'healthiyo.voice';

export function getPreferredVoiceName(): string | null {
  try {
    return localStorage.getItem(VOICE_KEY);
  } catch {
    return null;
  }
}

export function setPreferredVoiceName(name: string | null): void {
  try {
    if (name) localStorage.setItem(VOICE_KEY, name);
    else localStorage.removeItem(VOICE_KEY);
  } catch {
    // storage unavailable
  }
}

/** English voices offered in the Voice screen (en-GB, en-US, en-IN). */
export function listEnglishVoices(): { name: string; lang: string }[] {
  const s = synth();
  if (!s) return [];
  return s
    .getVoices()
    .filter((v) => /^en-(GB|US|IN)$/i.test(v.lang ?? ''))
    .map((v) => ({ name: v.name, lang: v.lang }));
}

/** Speaks a short sample with a specific voice (used by the Voice screen's Play sample). */
export function speakSample(text: string, voiceName: string): void {
  const s = synth();
  if (!s) return;
  const v = s.getVoices().find((x) => x.name === voiceName);
  s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = v?.lang ?? 'en-GB';
  if (v) u.voice = v;
  s.speak(u);
}

let unlocked = false;
let voice: SpeechSynthesisVoice | null = null;
let voicesBound = false;

function synth(): SpeechSynthesis | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
}

export function isMuted(): boolean {
  return localStorage.getItem(MUTE_KEY) === 'off';
}

export function setMuted(muted: boolean): void {
  localStorage.setItem(MUTE_KEY, muted ? 'off' : 'on');
  if (muted) cancel();
}

function pickVoice(): SpeechSynthesisVoice | null {
  const s = synth();
  if (!s) return null;
  const voices = s.getVoices();
  const preferred = getPreferredVoiceName();
  if (preferred) {
    const chosen = voices.find((v) => v.name === preferred);
    if (chosen) return chosen;
  }
  return voices.find((v) => v.lang?.toLowerCase() === 'en-gb') ?? voices.find((v) => v.lang?.toLowerCase().startsWith('en')) ?? null;
}

function bindVoices(): void {
  const s = synth();
  if (!s || voicesBound) return;
  voicesBound = true;
  voice = pickVoice();
  s.addEventListener?.('voiceschanged', () => {
    voice = pickVoice();
  });
}

/**
 * iPhone unlock: call synchronously inside a tap handler (Scan barcode, Go,
 * Photo, Photograph the label, Check for my family). Once per session, and
 * only when not muted, it speaks an empty utterance so later speech works.
 */
export function unlockSpeech(): void {
  const s = synth();
  if (!s || unlocked || isMuted()) return;
  unlocked = true;
  s.speak(new SpeechSynthesisUtterance(''));
}

export interface SpeakHandlers {
  onStart?: () => void;
  onBoundary?: (charIndex: number) => void;
  onEnd?: () => void;
}

/** Speaks text in en-GB (prefers an en-GB voice; falls back to the default). */
let speakingNow = false;

/** True while a verdict is being read aloud. */
export function isSpeaking(): boolean {
  return speakingNow;
}

export function speak(text: string, handlers: SpeakHandlers = {}): void {
  const s = synth();
  if (!s) {
    handlers.onEnd?.();
    return;
  }
  bindVoices();
  s.cancel();
  speakingNow = true;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-GB';
  if (voice) utterance.voice = voice;
  utterance.onstart = () => handlers.onStart?.();
  utterance.onboundary = (e) => handlers.onBoundary?.(e.charIndex);
  utterance.onend = () => {
    speakingNow = false;
    handlers.onEnd?.();
  };
  utterance.onerror = () => {
    speakingNow = false;
    handlers.onEnd?.();
  };
  s.speak(utterance);
}

export function cancel(): void {
  speakingNow = false;
  synth()?.cancel();
}

// ---------------------------------------------------------------------------
// Browser speech recognition (fallback when the server Whisper call is not
// available, e.g. no OpenAI-compatible ASR key). Chrome/Edge only.
// ---------------------------------------------------------------------------

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function browserSpeechAvailable(): boolean {
  return recognitionCtor() !== null;
}

export interface BrowserListenHandlers {
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}

/** One spoken answer via the browser's speech recognition. Returns a stop function. */
export function listenWithBrowser(lang: string, handlers: BrowserListenHandlers): () => void {
  const Ctor = recognitionCtor();
  if (!Ctor) {
    handlers.onError('Voice is not available in this browser. Type the answer instead.');
    handlers.onEnd();
    return () => {};
  }
  const rec = new Ctor();
  rec.lang = lang;
  rec.interimResults = false;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  let ended = false;
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
    }
  };
  rec.onerror = (e) => {
    const code = e.error ?? '';
    const msg =
      code === 'not-allowed' || code === 'service-not-allowed'
        ? 'Microphone is blocked. Allow the microphone or type the answer.'
        : code === 'no-speech'
          ? "I didn't catch that. Try again or type it."
          : 'Voice recognition failed. Try again or type it.';
    handlers.onError(msg);
  };
  rec.onend = () => {
    if (ended) return;
    ended = true;
    if (finalText.trim()) handlers.onFinal(finalText.trim());
    handlers.onEnd();
  };
  try {
    rec.start();
  } catch {
    handlers.onError('Voice recognition could not start. Try again or type it.');
    handlers.onEnd();
    return () => {};
  }
  return () => {
    try {
      rec.stop();
    } catch {
      // already stopped
    }
  };
}

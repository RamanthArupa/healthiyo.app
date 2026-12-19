// Speech output (en-GB): one place for the voice bar and the iPhone unlock.
// Mute is saved in localStorage under the same key the old Read-aloud toggle used.

const MUTE_KEY = 'healthiyo.speak';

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
export function speak(text: string, handlers: SpeakHandlers = {}): void {
  const s = synth();
  if (!s) {
    handlers.onEnd?.();
    return;
  }
  bindVoices();
  s.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-GB';
  if (voice) utterance.voice = voice;
  utterance.onstart = () => handlers.onStart?.();
  utterance.onboundary = (e) => handlers.onBoundary?.(e.charIndex);
  utterance.onend = () => handlers.onEnd?.();
  utterance.onerror = () => handlers.onEnd?.();
  s.speak(utterance);
}

export function cancel(): void {
  synth()?.cancel();
}

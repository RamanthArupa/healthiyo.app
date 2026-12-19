// Install prompt state (mock 8). Android/desktop Chrome & Edge fire
// beforeinstallprompt; iPhone/iPad Safari has no prompt, so we show the steps.

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'healthiyo.install.dismissedUntil';
const SEVEN_DAYS = 7 * 86_400_000;

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

/** Call once at startup, before React renders, so the mini-infobar never shows. */
export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

export function subscribeInstall(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as { standalone?: boolean }).standalone === true
  );
}

export function isIOS(): boolean {
  const ua = navigator.userAgent;
  const iPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod/.test(ua) || iPadOS;
}

/** iOS Safari proper (not Chrome/Firefox/Edge on iOS, and not in-app browsers). */
export function isIOSSafari(): boolean {
  if (!isIOS()) return false;
  const ua = navigator.userAgent;
  const safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return safari && !isInAppBrowser();
}

export function isInAppBrowser(): boolean {
  return /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Line\/|Twitter|TikTok|Snapchat|MicroMessenger/i.test(navigator.userAgent);
}

export function canPromptInstall(): boolean {
  return deferred !== null;
}

export function dismissedRecently(): boolean {
  const until = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
  return Number.isFinite(until) && until > Date.now();
}

export function dismissInstall(): void {
  localStorage.setItem(DISMISS_KEY, String(Date.now() + SEVEN_DAYS));
  notify();
}

/** Events allowlist only gains these names in migration 0006; until then the insert is refused and skipped quietly. */
export async function logInstallEvent(name: 'install_prompt_shown' | 'install_accepted'): Promise<void> {
  try {
    const { supabase } = await import('./supabase');
    if (!supabase) return;
    await supabase.from('events').insert({ name, source: 'pwa' });
  } catch {
    // quietly
  }
}

/** Shows the native prompt. Resolves true when the user accepted. */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const evt = deferred;
  deferred = null;
  notify();
  await evt.prompt();
  const choice = await evt.userChoice;
  return choice.outcome === 'accepted';
}

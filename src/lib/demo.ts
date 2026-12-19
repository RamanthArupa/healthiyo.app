// "Try the demo menu" visibility. Shown on the Scan home until the user does
// anything there (hidden for the rest of the session) or opens the demo menu
// or completes a first real scan (hidden for good, in localStorage).

const SESSION_KEY = 'healthiyo.demo.hidden';
const DONE_KEY = 'healthiyo.demo.done';

export interface DemoFlags {
  /** Any action on the Scan home this session (Scan, Check, Read the label, demo Open, tab switch, profile pill). */
  hiddenThisSession: boolean;
  /** Demo opened, or a first real scan completed (localStorage). */
  doneForGood: boolean;
}

/** First open shows it; any action hides it for the session; demo opened or first scan done hides it for good. */
export function shouldShowDemo(flags: DemoFlags): boolean {
  return !flags.hiddenThisSession && !flags.doneForGood;
}

function storage(kind: 'session' | 'local'): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return kind === 'session' ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

export function demoVisibleNow(): boolean {
  return shouldShowDemo({
    hiddenThisSession: storage('session')?.getItem(SESSION_KEY) === '1',
    doneForGood: storage('local')?.getItem(DONE_KEY) === '1',
  });
}

/** Hides the card for the rest of this session. */
export function hideDemoForSession(): void {
  try {
    storage('session')?.setItem(SESSION_KEY, '1');
  } catch {
    // storage unavailable
  }
}

/** Hides the card for good: the demo menu was opened or a first real scan completed. */
export function markDemoDone(): void {
  try {
    storage('local')?.setItem(DONE_KEY, '1');
    storage('session')?.setItem(SESSION_KEY, '1');
  } catch {
    // storage unavailable
  }
}

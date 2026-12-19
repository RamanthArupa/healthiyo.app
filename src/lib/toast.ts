// App-wide toast: one at a time. Status toasts hide after 3 s; error toasts stay until tapped.

export interface ToastState {
  id: number;
  message: string;
  kind: 'status' | 'error';
}

let current: ToastState | null = null;
let seq = 0;
let timer: number | null = null;
const watchers = new Set<() => void>();
const notify = () => watchers.forEach((w) => w());

export function showToast(message: string, kind: 'status' | 'error' = 'status'): void {
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
  seq += 1;
  current = { id: seq, message, kind };
  notify();
  if (kind === 'status') {
    timer = window.setTimeout(() => {
      timer = null;
      dismissToast();
    }, 3000);
  }
}

export function dismissToast(): void {
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
  if (!current) return;
  current = null;
  notify();
}

export function currentToast(): ToastState | null {
  return current;
}

export function subscribeToast(fn: () => void): () => void {
  watchers.add(fn);
  return () => {
    watchers.delete(fn);
  };
}

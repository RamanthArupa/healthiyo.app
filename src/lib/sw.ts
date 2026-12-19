// Service worker update flow (registerType 'prompt'): never reload silently.
import { registerSW } from 'virtual:pwa-register';

let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
let ready = false;
const listeners = new Set<(ready: boolean) => void>();

export function initSW(): void {
  if (updateSW) return;
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      ready = true;
      listeners.forEach((l) => l(true));
    },
  });
}

export function onUpdateReady(cb: (ready: boolean) => void): () => void {
  listeners.add(cb);
  cb(ready);
  return () => {
    listeners.delete(cb);
  };
}

export function applyUpdate(): void {
  void updateSW?.(true);
}

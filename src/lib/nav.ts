// Back-navigation stack. Every layer on top of a tab (sub-screen, result view,
// sheet, dialog) registers itself; opening pushes a history entry, closing by
// our own button calls history.back(), and popstate (browser / Android Back)
// closes only the topmost layer. A dirty layer asks before closing.

export type LayerKind = 'sheet' | 'dialog' | 'screen';

export interface LayerEntry {
  id: string;
  kind: LayerKind;
  onClose: () => void;
  /** True when the layer holds unsaved input and must ask "Discard changes?". */
  isDirty?: () => boolean;
}

export interface NavEnv {
  pushState(data: unknown): void;
  replaceState(data: unknown): void;
  back(): void;
  getState(): unknown;
  /** Subscribes to popstate; returns an unsubscribe function. */
  subscribe(fn: () => void): () => void;
}

export interface NavStack {
  push(entry: LayerEntry): void;
  /** Close from our own button: history.back() → popstate → topmost close (with guard). */
  requestClose(id: string, opts?: { skipGuard?: boolean }): void;
  /** Handle a popstate; returns the id of a dirty layer awaiting "Discard changes?". */
  handlePop(): string | null;
  top(): LayerEntry | null;
  layers(): LayerEntry[];
  pendingDiscard(): LayerEntry | null;
  keepEditing(): void;
  discard(): void;
  /** Deep links opened directly: put the Scan home under the entry on first load. */
  ensureBackUnderDeepLink(id: string, onClose: () => void): void;
  hasLayer(id: string): boolean;
  /** Notified when the discard prompt opens or closes. */
  subscribe(fn: () => void): () => void;
}

export function createNavStack(env: NavEnv): NavStack {
  const stack: LayerEntry[] = [];
  let discardEntry: LayerEntry | null = null;
  let skipGuardFor: string | null = null;
  // Set by requestClose(id) right before history.back(): the next popstate must
  // close THIS layer, even if another layer was pushed in the meantime.
  let closingId: string | null = null;
  const watchers = new Set<() => void>();
  const notify = () => watchers.forEach((w) => w());

  const pushStateFor = (id: string) => env.pushState({ healthiyoLayer: id });

  const closeEntry = (entry: LayerEntry) => {
    const idx = stack.indexOf(entry);
    if (idx >= 0) stack.splice(idx, 1);
    entry.onClose();
  };

  const handlePop = (): string | null => {
    const pending = closingId;
    closingId = null;
    const entry = pending ? stack.find((e) => e.id === pending) ?? null : stack[stack.length - 1] ?? null;
    if (!entry) return null;
    if (skipGuardFor === entry.id) {
      skipGuardFor = null;
      closeEntry(entry);
      return null;
    }
    if (entry.isDirty?.()) {
      // History already stepped back: restore the entry so "Keep editing" stays put.
      pushStateFor(entry.id);
      discardEntry = entry;
      notify();
      return entry.id;
    }
    closeEntry(entry);
    return null;
  };

  env.subscribe(() => {
    handlePop();
  });

  return {
    push(entry) {
      stack.push(entry);
      pushStateFor(entry.id);
    },
    requestClose(id, opts) {
      const idx = stack.findIndex((e) => e.id === id);
      if (idx < 0) return;
      if (idx === stack.length - 1) {
        closingId = id;
        // skipGuard: the layer closed itself on purpose (saved, or programmatically) — no discard prompt.
        if (opts?.skipGuard) skipGuardFor = id;
        env.back();
      } else {
        closeEntry(stack[idx]);
      }
    },
    handlePop,
    top: () => stack[stack.length - 1] ?? null,
    layers: () => [...stack],
    pendingDiscard: () => discardEntry,
    keepEditing() {
      discardEntry = null;
      notify();
    },
    discard() {
      const entry = discardEntry;
      discardEntry = null;
      notify();
      if (!entry) return;
      skipGuardFor = entry.id;
      env.back();
    },
    subscribe(fn) {
      watchers.add(fn);
      return () => {
        watchers.delete(fn);
      };
    },
    ensureBackUnderDeepLink(id, onClose) {
      const state = env.getState() as { healthiyoLayer?: unknown } | null;
      if (state && typeof state === 'object' && state.healthiyoLayer) return;
      env.replaceState({ healthiyoLayer: 'scan-home' });
      stack.push({ id, kind: 'screen', onClose });
      pushStateFor(id);
    },
    hasLayer: (id) => stack.some((e) => e.id === id),
  };
}

function browserEnv(): NavEnv {
  return {
    pushState: (d) => window.history.pushState(d, ''),
    replaceState: (d) => window.history.replaceState(d, ''),
    back: () => window.history.back(),
    getState: () => window.history.state,
    subscribe: (fn) => {
      const h = () => fn();
      window.addEventListener('popstate', h);
      return () => window.removeEventListener('popstate', h);
    },
  };
}

const inertEnv: NavEnv = {
  pushState: () => {},
  replaceState: () => {},
  back: () => {},
  getState: () => null,
  subscribe: () => () => {},
};

/** The app-wide stack (browser history in the browser, inert during SSR/tests). */
export const nav: NavStack = createNavStack(typeof window !== 'undefined' ? browserEnv() : inertEnv);

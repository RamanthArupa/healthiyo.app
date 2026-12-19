// Minimal jsdom globals for component tests. Import this module FIRST.

import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://www.healthiyo.com/' });
const w = dom.window as unknown as Record<string, unknown>;
const g = globalThis as unknown as Record<string, unknown>;

const keys = [
  'window',
  'document',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'HTMLAnchorElement',
  'SVGElement',
  'Element',
  'Node',
  'NodeList',
  'Event',
  'CustomEvent',
  'MouseEvent',
  'KeyboardEvent',
  'PopStateEvent',
  'FocusEvent',
  'TouchEvent',
  'MutationObserver',
  'MutationObserver',
  'DocumentFragment',
  'localStorage',
  'sessionStorage',
  'history',
  'location',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
];
for (const k of keys) {
  if (w[k] !== undefined) g[k] = w[k];
}
g.window = dom.window;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
g.IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no matchMedia; components only ask about reduced motion / standalone.
(dom.window as unknown as Record<string, unknown>).matchMedia = (query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
});
if (typeof (globalThis as { matchMedia?: unknown }).matchMedia !== 'function') {
  g.matchMedia = (dom.window as unknown as Record<string, unknown>).matchMedia;
}

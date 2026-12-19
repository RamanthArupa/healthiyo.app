// Event-menu QR codes: only a URL on this app's own origin with the exact path
// /m/<10-char slug> opens a menu. Anything else is refused and never fetched.

const MENU_PATH = /^\/m\/([a-z0-9]{10})$/;

export function menuSlugFromQr(raw: string, origin: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return null;
  }
  let url: URL;
  try {
    url = new URL(text, base);
  } catch {
    return null;
  }
  // javascript:, data:, mailto: and other schemes resolve to origin "null" or another origin.
  if (url.origin !== base.origin) return null;
  if (url.protocol !== base.protocol) return null;
  if (url.username || url.password) return null;
  const match = MENU_PATH.exec(url.pathname);
  return match ? match[1] : null;
}

/** A plain numeric barcode payload (EAN/UPC), as text. */
export function isBarcodeText(raw: string): boolean {
  return /^\d{8,14}$/.test(raw.trim());
}

/** True when a decoded QR payload looks like a URL or scheme (i.e. a QR, not a barcode). */
export function looksLikeUrl(raw: string): boolean {
  const t = raw.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('/');
}

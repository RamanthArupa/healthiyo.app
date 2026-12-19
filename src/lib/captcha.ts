// Cloudflare Turnstile (invisible) for Supabase CAPTCHA. Only loaded when
// VITE_TURNSTILE_SITE_KEY is set; otherwise nothing is fetched.

const env = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {}) as Record<string, string | undefined>;
const SITE_KEY = env.VITE_TURNSTILE_SITE_KEY;

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  execute(widgetId: string): Promise<void> | void;
  remove(widgetId: string): void;
}

let scriptPromise: Promise<void> | null = null;

export function captchaEnabled(): boolean {
  return Boolean(SITE_KEY);
}

function loadScript(): Promise<void> {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const w = window as unknown as { turnstile?: TurnstileApi };
    if (w.turnstile) {
      resolve();
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Captcha failed to load'));
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/** Returns a Turnstile token, or undefined when CAPTCHA is not configured or fails (Supabase decides). */
export async function getCaptchaToken(): Promise<string | undefined> {
  if (!SITE_KEY) return undefined;
  try {
    await loadScript();
    const t = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
    if (!t) return undefined;
    return await new Promise<string | undefined>((resolve) => {
      const el = document.createElement('div');
      el.style.display = 'none';
      document.body.appendChild(el);
      let done = false;
      const finish = (token?: string) => {
        if (done) return;
        done = true;
        try {
          t.remove(widgetId);
        } catch {
          // already removed
        }
        el.remove();
        resolve(token);
      };
      const widgetId = t.render(el, {
        sitekey: SITE_KEY,
        size: 'invisible',
        callback: (token: string) => finish(token),
        'error-callback': () => finish(undefined),
        'timeout-callback': () => finish(undefined),
      });
      try {
        void Promise.resolve(t.execute(widgetId)).catch(() => finish(undefined));
      } catch {
        finish(undefined);
      }
      window.setTimeout(() => finish(undefined), 15000);
    });
  } catch {
    return undefined;
  }
}

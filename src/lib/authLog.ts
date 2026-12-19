// Remembers the last auth error (code, message, time) for Diagnostics. No tokens.

const KEY = 'healthiyo.lastAuthError';

export interface LastAuthError {
  code: string;
  message: string;
  at: string;
}

export function recordAuthError(err: unknown): void {
  const e = (err ?? {}) as { code?: unknown; message?: unknown };
  const entry: LastAuthError = {
    code: typeof e.code === 'string' ? e.code : '',
    message: typeof e.message === 'string' ? e.message : String(err ?? ''),
    at: new Date().toISOString(),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(entry));
  } catch {
    // storage unavailable
  }
}

export function lastAuthError(): LastAuthError | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastAuthError>;
    if (!parsed || typeof parsed.at !== 'string') return null;
    return { code: parsed.code ?? '', message: parsed.message ?? '', at: parsed.at };
  } catch {
    return null;
  }
}

/** True when the last error mentions captcha. */
export function lastErrorMentionsCaptcha(entry: LastAuthError | null): boolean {
  if (!entry) return false;
  return /captcha/i.test(`${entry.code} ${entry.message}`);
}

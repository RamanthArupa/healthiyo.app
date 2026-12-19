// Auth error helpers shared by the app (pure and unit-tested).

/**
 * True when linking an email or Google identity to the current guest failed
 * because that identity already belongs to another (saved) account.
 */
export function isIdentityTakenError(err: unknown): boolean {
  const e = (err ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const message = typeof e.message === 'string' ? e.message : '';
  if (code === 'identity_already_exists' || code === 'user_already_exists' || code === 'email_exists') return true;
  return /already (has an account|(?:been )?registered|exists|linked)/i.test(message);
}

/** 6-digit one-time code input: digits only, at most 6. */
export function sanitizeOtpCode(input: string): string {
  return input.replace(/\D/g, '').slice(0, 6);
}

/** One plain sentence for any Supabase auth error; never a silent failure. */
export function authErrorMessage(err: unknown): string {
  const e = (err ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const message = typeof e.message === 'string' ? e.message : '';
  if (isIdentityTakenError(err)) return 'That email already has an account. Sign in instead.';
  if (code === 'otp_expired' || /invalid.*token|token.*expired|invalid otp|otp.*invalid/i.test(message)) {
    return 'That code is wrong or has expired. Send a new one.';
  }
  if (code === 'over_email_send_rate_limit' || /rate limit/i.test(message)) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  if (code === 'email_address_invalid' || code === 'validation_failed' || /invalid.*email|unable to validate email/i.test(message)) {
    return 'That email address looks wrong. Check it and try again.';
  }
  return message || 'Something went wrong. Try again.';
}

/** The plain sentence plus the Supabase error code, e.g. "… (otp_expired)". */
export function authErrorLine(err: unknown): string {
  const e = (err ?? {}) as { code?: unknown };
  const code = typeof e.code === 'string' && e.code ? e.code : '';
  const base = authErrorMessage(err);
  return code ? `${base} (${code})` : base;
}

/** Mask an email for status lines: a***@gmail.com */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  return `${(local ?? '').slice(0, 1)}***@${domain}`;
}

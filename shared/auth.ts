// Auth error helpers shared by the app.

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

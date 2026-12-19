// Observability: api_requests / api_errors middleware (owner ids hashed with
// OBS_SALT, never raw), fixed error messages, and event helpers for the
// admin aggregates. Service role only; no request bodies, headers or tokens.

import type { RequestHandler } from 'express';
import { createHash } from 'node:crypto';
import { admin } from './supabaseAdmin';

/** sha256(user id + OBS_SALT) — the only owner identifier stored in api_requests. */
export function ownerHash(userId: string): string {
  return createHash('sha256').update(`${userId}${process.env.OBS_SALT ?? ''}`).digest('hex');
}

/** Fixed code -> message map; never raw error text from a thrown error. */
export const ERROR_MESSAGES: Record<string, string> = {
  http_400: 'The request was not valid',
  http_401: 'A valid sign-in was required',
  http_403: 'The account is not allowed to do this',
  http_404: 'Nothing was found',
  http_409: 'The request conflicted with existing data',
  http_422: 'The request could not be processed',
  http_429: 'Too many requests, slow down',
  http_500: 'Something went wrong on our side',
  http_502: 'A service we depend on was unreachable',
  http_503: 'A service we depend on is not configured',
  parse_failed: 'A response could not be parsed',
};

export function errorCodeFor(status: number): string {
  return `http_${status}`;
}

/** Route templates: ids, barcodes and long numbers become :param. */
export function routeTemplate(path: string): string {
  return path
    .split('/')
    .map((seg) => (/^\d{4,}$/.test(seg) || /^[0-9a-f-]{8,}$/i.test(seg) ? ':param' : seg))
    .join('/');
}

/** Logs every /api call (not the webhook): route template, status, ms, owner_hash. */
export const logApiRequests: RequestHandler = (req, res, next) => {
  if (!admin || req.path === '/api/checkout/webhook') {
    next();
    return;
  }
  const db = admin;
  const started = Date.now();
  const route = routeTemplate(req.path);
  res.on('finish', () => {
    const ms = Date.now() - started;
    const owner = typeof res.locals.userId === 'string' ? ownerHash(res.locals.userId) : null;
    const status = res.statusCode;
    void (async () => {
      try {
        await db.from('api_requests').insert({ route, status, ms, owner_hash: owner });
        if (status >= 400) {
          const code = errorCodeFor(status);
          await db.from('api_errors').insert({ route, status, code, message: ERROR_MESSAGES[code] ?? 'Something went wrong' });
        }
      } catch {
        // observability must never break the response
      }
    })();
  });
  next();
};

/** Server-side event write (service role): fixed names and sources only. */
export async function recordEvent(userId: string, name: string, source?: string): Promise<void> {
  if (!admin) return;
  try {
    await admin.from('events').insert({ owner_id: userId, name, source: source ?? null });
  } catch {
    // observability must never break the request
  }
}

/** Scan gate outcome: 'locked' | 'free_red' | 'qr_menu' (a menu QR led here). */
export function recordGateOutcome(userId: string, source: 'locked' | 'free_red' | 'qr_menu'): void {
  void recordEvent(userId, 'scan_gate', source);
}

/** Writes first_scan once per household (call before inserting the scan rows). */
export async function recordFirstScanIfFirst(userId: string): Promise<void> {
  if (!admin) return;
  try {
    const { count } = await admin.from('scans').select('id', { count: 'exact', head: true }).eq('owner_id', userId);
    if ((count ?? 0) === 0) await recordEvent(userId, 'first_scan');
  } catch {
    // ignore
  }
}

/** Daily prune of observability rows (90-day retention) + menu metrics refresh. */
export function startObservabilityJobs(): void {
  const run = () => {
    if (!admin) return;
    const db = admin;
    void (async () => {
      try {
        await db.rpc('obs_prune');
        console.log('obs_prune done');
      } catch (err) {
        console.error('obs_prune failed', err);
      }
    })();
  };
  run();
  const day = 24 * 60 * 60 * 1000;
  const timer = setInterval(run, day);
  timer.unref?.();
}

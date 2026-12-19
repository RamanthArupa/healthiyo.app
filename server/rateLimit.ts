import type { RequestHandler } from 'express';
import { RateLimiter } from '../shared/rateLimit';

// ponytail: in-memory fixed windows; fine for one Render instance, move to a shared store if scaled out.
export const limiters = {
  lookup: new RateLimiter(60, 60_000), // 60 lookups a minute
  labelMinute: new RateLimiter(10, 60_000), // 10 label reads a minute
  labelDay: new RateLimiter(100, 86_400_000), // 100 label reads a day
  onboarding: new RateLimiter(20, 60_000), // 20 onboarding calls a minute
  checkout: new RateLimiter(10, 60_000), // 10 checkout orders a minute
  menuCreate: new RateLimiter(10, 86_400_000), // 10 menu creates a day (the DB count enforces the real limit)
  labelIP: new RateLimiter(30, 3_600_000), // 30 label reads an hour per IP
  accountDelete: new RateLimiter(3, 86_400_000), // 3 account deletions a day
  accountExport: new RateLimiter(5, 86_400_000), // 5 data exports a day
  publicProduct: new RateLimiter(30, 60_000), // 30 public product views a minute per IP
  publicEvent: new RateLimiter(30, 60_000), // 30 public event pings a minute per IP
  providerRead: new RateLimiter(60, 60_000), // 60 provider reads a minute per user
  providerWrite: new RateLimiter(20, 60_000), // 20 provider writes a minute per user
  voiceMinute: new RateLimiter(30, 60_000), // 30 voice calls a minute per user
  voiceDay: new RateLimiter(300, 86_400_000), // 300 voice calls a day per user
};

/** Per-user rate limit middleware. Must run after requireUser. */
export function rateLimit(...checks: RateLimiter[]): RequestHandler {
  return (_req, res, next) => {
    const key = String(res.locals.userId ?? 'anonymous');
    for (const limiter of checks) {
      if (!limiter.consume(key)) {
        res.status(429).json({ error: 'Too many requests, try again shortly' });
        return;
      }
    }
    next();
  };
}

/** Per-IP rate limit middleware, for endpoints where per-user limits are not enough (shared devices, bots). Requires trust proxy so req.ip is the client. */
export function rateLimitIP(...checks: RateLimiter[]): RequestHandler {
  return (req, res, next) => {
    const key = `ip:${req.ip ?? 'unknown'}`;
    for (const limiter of checks) {
      if (!limiter.consume(key)) {
        res.status(429).json({ error: 'Too many requests, try again shortly' });
        return;
      }
    }
    next();
  };
}

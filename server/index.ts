import express from 'express';
import type { RequestHandler } from 'express';
import { createClient } from '@supabase/supabase-js';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { onboardingFollowUps } from './onboarding';
import { productLookup } from './product';
import { labelRead } from './label';
import { scanBarcode, creditsBalance } from './scan';
import { createOrder, verifyPayment, razorpayWebhook } from './payments';
import { listMenus, createMenu, addDish, publishMenu, deleteMenu, publicMenu, unlockMenu } from './menus';
import { limiters, rateLimit } from './rateLimit';

const PORT = Number(process.env.PORT ?? 3000);
const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const authClient =
  supabaseUrl && supabaseKey
    ? createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;

/** Rejects any /api call without a valid Supabase access token. */
export const requireUser: RequestHandler = async (req, res, next) => {
  if (!authClient) {
    res.status(503).json({ error: 'Supabase is not configured' });
    return;
  }
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) {
    res.status(401).json({ error: 'Missing access token' });
    return;
  }
  const { data, error } = await authClient.auth.getClaims(token);
  const sub = data?.claims?.sub;
  if (error || typeof sub !== 'string') {
    res.status(401).json({ error: 'Invalid access token' });
    return;
  }
  res.locals.userId = sub;
  // Anonymous guest sessions are valid tokens; some endpoints refuse them.
  res.locals.isAnonymous = (data?.claims as Record<string, unknown> | undefined)?.is_anonymous === true;
  next();
};

const app = express();
// The Razorpay webhook checks the HMAC over the raw body, so it must be registered before express.json().
app.post('/api/webhooks/razorpay', express.raw({ type: '*/*' }), razorpayWebhook);
app.use(express.json({ limit: '12mb' }));

app.get('/api/hello', requireUser, (_req, res) => {
  res.json({ message: 'Hello from Healthiyo', userId: res.locals.userId });
});

app.post('/api/onboarding/followups', requireUser, rateLimit(limiters.onboarding), onboardingFollowUps);

app.get('/api/product/:barcode', requireUser, rateLimit(limiters.lookup), productLookup);

app.post('/api/scan', requireUser, rateLimit(limiters.lookup), scanBarcode);

app.get('/api/credits', requireUser, creditsBalance);

app.post('/api/label/read', requireUser, rateLimit(limiters.labelMinute, limiters.labelDay), labelRead);

app.post('/api/checkout/order', requireUser, rateLimit(limiters.checkout), createOrder);

app.post('/api/checkout/verify', requireUser, verifyPayment);

// Event menus: organiser writes are server-enforced; the public read is unauthenticated.
app.get('/api/menus', requireUser, listMenus);
app.post('/api/menus', requireUser, rateLimit(limiters.menuCreate), createMenu);
app.post('/api/menus/:id/dishes', requireUser, rateLimit(limiters.lookup), addDish);
app.post('/api/menus/:id/publish', requireUser, publishMenu);
app.delete('/api/menus/:id', requireUser, deleteMenu);

app.get('/api/public/menu/:slug', publicMenu);

app.post('/api/menu/:slug/unlock', requireUser, rateLimit(limiters.lookup), unlockMenu);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`Healthiyo listening on http://localhost:${PORT}`);
});

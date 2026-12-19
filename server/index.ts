import express from 'express';
import type { RequestHandler } from 'express';
import { createClient } from '@supabase/supabase-js';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { onboardingFollowUps } from './onboarding';
import { productLookup, lookupProduct } from './product';
import { publicProduct, publicEvent, buildPublicProduct } from './public';
import { labelRead } from './label';
import { voiceTranscribe, voiceParse } from './voice';
import { scanBarcode, creditsBalance } from './scan';
import { swapsForBarcode, markSwapTaken } from './swaps';
import { deleteAccount, exportAccount, deleteScan, deleteReaction, clearHistory } from './account';
import { exportPdf, exportLink } from './pdf';
import { requireAdmin, adminDashboard, adminExportCsv } from './admin';
import { logApiRequests, startObservabilityJobs } from './observability';
import { createOrder, verifyPayment, razorpayWebhook } from './payments';
import { listMenus, createMenu, addDish, publishMenu, deleteMenu, publicMenu, unlockMenu } from './menus';
import { limiters, rateLimit, rateLimitIP } from './rateLimit';
import { admin } from './supabaseAdmin';
import { isMenuExpired } from '../shared/menuCheck';
import { latestSnapshot, ensureDemoMenuSnapshot, listProviderDishes, createProviderDish, importProviderMenu, publishProviderMenu } from './menuProviders';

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
// Render sits behind one proxy; trust its X-Forwarded-For so req.ip is the real client.
app.set('trust proxy', 1);
// The Razorpay webhook checks the HMAC over the raw body, so it must be registered before express.json().
app.post('/api/webhooks/razorpay', express.raw({ type: '*/*' }), razorpayWebhook);
app.use(express.json({ limit: '12mb' }));

// Observability: every /api call (not the webhook) is logged with a hashed owner.
app.use('/api', logApiRequests);

app.get('/api/hello', requireUser, (_req, res) => {
  res.json({ message: 'Hello from Healthiyo', userId: res.locals.userId });
});

app.post('/api/onboarding/followups', requireUser, rateLimit(limiters.onboarding), onboardingFollowUps);

app.get('/api/product/:barcode', requireUser, rateLimit(limiters.lookup), productLookup);

app.post('/api/scan', requireUser, rateLimit(limiters.lookup), scanBarcode);

app.get('/api/swaps/:barcode', requireUser, rateLimit(limiters.lookup), swapsForBarcode);
app.post('/api/swaps/:barcode/taken', requireUser, rateLimit(limiters.lookup), markSwapTaken);

app.get('/api/credits', requireUser, creditsBalance);

// Account controls: delete account, export data, delete history.
app.get('/api/account/export', requireUser, rateLimit(limiters.accountExport), exportAccount);
// PDF: ?t=<one-time token> needs no header (Android download manager); otherwise requireUser + 5 a day.
const exportPdfGuard: RequestHandler = (req, res, next) => {
  if (typeof req.query.t === 'string' && req.query.t) {
    next();
    return;
  }
  requireUser(req, res, () => rateLimit(limiters.accountExport)(req, res, next));
};
app.get('/api/account/export.pdf', exportPdfGuard, exportPdf);
app.post('/api/account/export-link', requireUser, rateLimit(limiters.accountExport), exportLink);

// Admin observability (aggregates only, audited, service-role reads).
app.get('/api/admin/dashboard', requireUser, requireAdmin, adminDashboard);
app.get('/api/admin/export.csv', requireUser, requireAdmin, adminExportCsv);
app.delete('/api/account', requireUser, rateLimit(limiters.accountDelete), deleteAccount);
app.delete('/api/scans/:id', requireUser, rateLimit(limiters.lookup), deleteScan);
app.delete('/api/reactions/:id', requireUser, rateLimit(limiters.lookup), deleteReaction);
app.delete('/api/history', requireUser, rateLimit(limiters.lookup), clearHistory);

app.post('/api/label/read', requireUser, rateLimit(limiters.labelMinute, limiters.labelDay), rateLimitIP(limiters.labelIP), labelRead);

// Voice setup: Whisper translation (audio never stored) and spoken-answer mapping.
app.post('/api/voice/transcribe', requireUser, rateLimit(limiters.voiceMinute, limiters.voiceDay), voiceTranscribe);
app.post('/api/voice/parse', requireUser, rateLimit(limiters.voiceMinute, limiters.voiceDay), voiceParse);

app.post('/api/checkout/order', requireUser, rateLimit(limiters.checkout), createOrder);

app.post('/api/checkout/verify', requireUser, verifyPayment);

// Event menus: organiser writes are server-enforced; the public read is unauthenticated.
app.get('/api/menus', requireUser, listMenus);
app.post('/api/menus', requireUser, rateLimit(limiters.menuCreate), createMenu);
app.post('/api/menus/:id/dishes', requireUser, rateLimit(limiters.lookup), addDish);
app.post('/api/menus/:id/publish', requireUser, publishMenu);
app.delete('/api/menus/:id', requireUser, deleteMenu);

app.get('/api/public/menu/:slug', publicMenu);

// Public shared-product page: no auth, per-IP limited.
app.get('/api/public/product/:barcode', rateLimitIP(limiters.publicProduct), publicProduct);
app.post('/api/public/events', rateLimitIP(limiters.publicEvent), publicEvent);

app.post('/api/menu/:slug/unlock', requireUser, rateLimit(limiters.lookup), unlockMenu);

// Menu providers (B2B preview): requireUser + provider role checks inside.
app.get('/api/provider/:providerId/dishes', requireUser, rateLimit(limiters.providerRead), listProviderDishes);
app.post('/api/provider/:providerId/dishes', requireUser, rateLimit(limiters.providerWrite), createProviderDish);
app.post('/api/provider/:providerId/menus/import', requireUser, rateLimit(limiters.providerWrite), importProviderMenu);
app.post('/api/provider/:providerId/menus/:menuId/publish', requireUser, rateLimit(limiters.providerWrite), publishProviderMenu);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const DIET_LD: Record<string, string> = {
  vegan: 'https://schema.org/VeganDiet',
  vegetarian: 'https://schema.org/VegetarianDiet',
  halal: 'https://schema.org/HalalDiet',
};

function jsonLdScript(obj: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
}

/** Open Graph tags (+ schema.org JSON-LD) for a public event menu, read server-side so link unfurlers see them. */
async function menuOgTags(slug: string, origin: string): Promise<{ title: string; tags: string } | null> {
  if (!admin) return null;
  const { data } = await admin
    .from('event_menus')
    .select('id, title, event_date, venue_note, kind, valid_to, menu_dishes(name, ingredients, contains, may_contain)')
    .eq('slug', slug)
    .maybeSingle();
  if (!data) return null;
  const gone = data.kind && data.kind !== 'event' ? Boolean(data.valid_to && new Date(`${data.valid_to}T23:59:59Z`).getTime() < Date.now()) : isMenuExpired(data.event_date);
  if (gone) return null;

  const snap = await latestSnapshot(data.id);
  const title = `${data.title} — menu`;
  const description = `${data.event_date ?? ''}${data.venue_note ? ` · ${data.venue_note}` : ''}. See the dishes and their listed allergens, then check every dish for your family.`.trim();
  const tags = [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${escapeHtml(`${origin}/m/${slug}`)}" />`,
    `<meta name="twitter:card" content="summary" />`,
  ];

  // schema.org Restaurant + Menu + MenuSection + MenuItem (all product text escaped via \u003c and JSON quoting).
  const sections = snap
    ? snap.snapshot.sections.map((s) => ({
        '@type': 'MenuSection',
        name: s.title,
        hasMenuItem: s.dishes.map((d) => ({
          '@type': 'MenuItem',
          name: d.name,
          ...(d.description ? { description: d.description } : {}),
          ...(d.diet_tags.length > 0
            ? { suitableForDiet: d.diet_tags.map((t) => DIET_LD[t]).filter(Boolean) }
            : {}),
        })),
      }))
    : [
        {
          '@type': 'MenuSection',
          name: 'Menu',
          hasMenuItem: ((data.menu_dishes ?? []) as { name: string }[]).map((d) => ({ '@type': 'MenuItem', name: d.name })),
        },
      ];
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: snap?.snapshot.provider?.name ?? data.title,
    ...(snap?.snapshot.provider?.city ? { address: { '@type': 'PostalAddress', addressLocality: snap.snapshot.provider.city } } : {}),
    hasMenu: {
      '@type': 'Menu',
      name: data.title,
      hasMenuSection: sections,
    },
  };
  tags.push(jsonLdScript(ld));
  return { title, tags: tags.join('\n    ') };
}

const LIGHT_WORDS: Record<string, string> = { red: 'High', amber: 'Medium', green: 'Low' };

/** Open Graph tags for a public shared product page, read server-side so WhatsApp shows a rich preview. */
async function productOgTags(barcode: string, origin: string): Promise<{ title: string; tags: string } | null> {
  const product = await lookupProduct(barcode);
  if (!product) return null;
  const pub = buildPublicProduct(product);
  const lights = pub.lights
    .map((l) => `${l.nutrient.charAt(0).toUpperCase()}${l.nutrient.slice(1)}: ${LIGHT_WORDS[l.band]} (${Number(l.value.toFixed(2))} g)`)
    .join(', ');
  const description = `${pub.brand ? `${pub.brand} · ` : ''}${lights ? `${lights} per 100 ${pub.isDrink ? 'ml' : 'g'}.` : ''} Check it for your own family.`;
  const title = `${pub.name} · Healthiyo`;
  const tags = [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${escapeHtml(`${origin}/p/${barcode}`)}" />`,
    `<meta property="og:image" content="${escapeHtml(`${origin}/og-card.png`)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].join('\n    ');
  return { title, tags };
}

if (fs.existsSync(distDir)) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    const slug = /^\/m\/([a-z0-9]{10})$/.exec(req.path)?.[1];
    const productBarcode = /^\/p\/(\d{8,14})$/.exec(req.path)?.[1];
    if (!slug && !productBarcode) {
      res.sendFile(indexHtmlPath);
      return;
    }
    void (async () => {
      try {
        const origin = `${req.protocol}://${req.get('host')}`;
        const og = slug ? await menuOgTags(slug, origin) : productBarcode ? await productOgTags(productBarcode, origin) : null;
        let html = await fs.promises.readFile(indexHtmlPath, 'utf8');
        if (og) {
          html = html
            .replace('<title>Healthiyo</title>', `<title>${escapeHtml(og.title)}</title>`)
            .replace('</head>', `    ${og.tags}\n  </head>`);
          res.set('Cache-Control', 'public, max-age=60');
        }
        res.type('html').send(html);
      } catch {
        res.sendFile(indexHtmlPath);
      }
    })();
  });
}

app.listen(PORT, () => {
  startObservabilityJobs();
  console.log(`Healthiyo listening on http://localhost:${PORT}`);
  // Gives the seeded demo menu its version-1 snapshot if it has none yet.
  void ensureDemoMenuSnapshot().catch((err) => console.error('Demo menu snapshot failed', err));
});

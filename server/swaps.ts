// "Better for everyone" swaps: same-category candidates from the same product
// database, qualified and ranked by the shared swap rule. Only answers for a
// barcode this user unlocked in the last hour.

import type { RequestHandler } from 'express';
import { rankSwaps, swapsAllowed, swapDeltaText, type RankedSwap, type SwapCandidate } from '../shared/swaps';
import type { HouseholdView } from '../shared/household';
import type { NutrientReading, VerdictStatus } from '../shared/foodVerdict';
import type { ProductResult } from '../shared/product';
import { lookupProduct, searchProducts } from './product';
import { evaluateForProfiles, loadProfiles, type AnyVerdict } from './scan';
import { admin } from './supabaseAdmin';

const MAX_SWAPS = 3;
const UNLOCK_WINDOW_MS = 3_600_000;

const SPONSORED_ENABLED = process.env.SPONSORED_ENABLED === 'true';
const SPONSORED_BARCODES = new Set(
  (process.env.SPONSORED_BARCODES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

export interface SwapItem extends RankedSwap {
  headline: string;
  statuses: { label: string; status: VerdictStatus; reason: string }[];
  /** One-line delta for the deciding nutrient, e.g. "-63% salt". */
  delta: string | null;
  /** Per-100 g values for the compare view. */
  nutrients: { salt: number | null; fat: number | null; sugars: number | null };
}

export interface SwapsDeps {
  db?: unknown;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface Chain extends PromiseLike<{ count?: number | null; data?: unknown; error: { message: string } | null }> {
  eq(column: string, value: unknown): Chain;
  gte(column: string, value: unknown): Chain;
  order(column: string, opts: { ascending: boolean }): Chain;
  limit(n: number): Chain;
}

interface SwapsDb {
  from(table: string): {
    select(columns: string, opts?: { count?: 'exact'; head?: boolean }): Chain;
    update(values: Record<string, unknown>): Chain;
    insert(row: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
    upsert(row: Record<string, unknown>, opts?: { onConflict?: string; ignoreDuplicates?: boolean }): PromiseLike<{ error: { message: string } | null }>;
  };
}

/** True when this user has a scan row for this barcode within the last hour (paid, already paid, or free red all save one). */
export async function hasRecentUnlock(db: unknown, ownerId: string, barcode: string, now: number): Promise<boolean> {
  if (!db) return false;
  const since = new Date(now - UNLOCK_WINDOW_MS).toISOString();
  const { count, error } = await (db as SwapsDb)
    .from('scans')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', ownerId)
    .eq('barcode', barcode)
    .gte('created_at', since);
  if (error) throw new Error(error.message);
  return Number(count ?? 0) > 0;
}

/** Core of GET /api/swaps/:barcode, split out so tests can pass a fake db and fetch. */
export async function swapsFor(
  ownerId: string,
  barcode: string,
  deps: SwapsDeps = {},
): Promise<{ status: number; body: unknown }> {
  const db = deps.db !== undefined ? deps.db : admin;
  const now = deps.now ?? Date.now;

  // Gate first: never return candidate verdicts for a product this user has not unlocked.
  if (!(await hasRecentUnlock(db, ownerId, barcode, now()))) {
    return { status: 402, body: { locked: true } };
  }

  const product = await lookupProduct(barcode, { db, fetchImpl: deps.fetchImpl, now: deps.now });
  if (!product) return { status: 404, body: { error: 'Product not found' } };

  const profiles = await loadProfiles(ownerId);
  const original = evaluateForProfiles(product, profiles);
  if (profiles.length === 0 || !original) return { status: 200, body: { candidates: [] } };

  const statuses = original.cards.map((c) => c.verdict.status);
  if (!swapsAllowed(statuses)) {
    // Brief section 6: swaps are blocked until the allergen panel is verified.
    return { status: 200, body: { candidates: [], blocked: true } };
  }

  // ONE search call, most specific category only, narrowed to the product's first country.
  const category = [...(product.categories ?? [])].slice(-1)[0] ?? null;
  if (!category) return { status: 200, body: { candidates: [] } };
  const country = product.countries?.[0] ?? null;
  const search = await searchProducts(category, country, product.kind, { db, fetchImpl: deps.fetchImpl, now: deps.now });
  if (!search.ok) return { status: 200, body: { candidates: [], retryLater: true } };

  const found = search.products.filter((p) => p.barcode !== barcode);
  const evaluated: { candidate: SwapCandidate; product: ProductResult; view: HouseholdView<AnyVerdict> }[] = [];
  for (const p of found) {
    const view = evaluateForProfiles(p, profiles);
    if (!view) continue;
    evaluated.push({
      product: p,
      view,
      candidate: {
        barcode: p.barcode,
        name: p.name,
        brand: p.brand,
        imageUrl: p.imageUrl,
        verdicts: view.cards.map((c) => c.verdict.status),
        sponsored: SPONSORED_ENABLED && SPONSORED_BARCODES.has(p.barcode) ? true : undefined,
      },
    });
  }

  const ranked = rankSwaps(statuses, evaluated.map((e) => e.candidate), { sponsoredEnabled: SPONSORED_ENABLED });
  const byBarcode = new Map(evaluated.map((e) => [e.candidate.barcode, e]));
  const strictest = original.strictest;
  const readings: NutrientReading[] = 'nutrients' in strictest ? (strictest as { nutrients: NutrientReading[] }).nutrients : [];

  const candidates: SwapItem[] = ranked.slice(0, MAX_SWAPS).map((r) => {
    const e = byBarcode.get(r.barcode)!;
    const n = e.product.food?.nutrients ?? {};
    return {
      ...r,
      headline: e.view.headline,
      statuses: e.view.cards.map((c) => ({ label: c.label, status: c.verdict.status, reason: c.verdict.reason })),
      delta: swapDeltaText(readings, n),
      nutrients: { salt: n.salt ?? null, fat: n.fat ?? null, sugars: n.sugars ?? null },
    };
  });

  return { status: 200, body: { candidates } };
}

/**
 * Sets scans.swapped_to on the user's latest scan of the original and records a
 * swap_taken event. Free: no credit charge and no new scan row.
 */
export async function recordSwapTaken(db: unknown, ownerId: string, barcode: string, swapBarcode: string): Promise<void> {
  if (!db) throw new Error('Server database is not configured');
  const client = db as SwapsDb;

  const { data, error } = await client
    .from('scans')
    .select('id')
    .eq('owner_id', ownerId)
    .eq('barcode', barcode)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const latest = Array.isArray(data) ? (data[0] as { id?: string } | undefined) : undefined;

  if (latest?.id) {
    const { error: updateError } = await client
      .from('scans')
      .update({ swapped_to: swapBarcode })
      .eq('id', latest.id)
      .eq('owner_id', ownerId);
    if (updateError) throw new Error(updateError.message);
  }

  const { error: eventError } = await client
    .from('events')
    .upsert({ owner_id: ownerId, name: 'swap_taken', source: 'tap' }, { onConflict: 'owner_id,name,source', ignoreDuplicates: true });
  if (eventError) throw new Error(eventError.message);
}

const FIXED_ERROR = 'Could not load swaps, try again';

/** GET /api/swaps/:barcode — same-category products that qualify as swaps for the household. */
export const swapsForBarcode: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
  const barcode = String(req.params.barcode ?? '').replace(/\D/g, '');
  if (!/^\d{8,14}$/.test(barcode)) {
    res.status(400).json({ error: 'Barcode must be 8 to 14 digits' });
    return;
  }
  try {
    const result = await swapsFor(ownerId, barcode);
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('Swaps failed', err);
    res.status(502).json({ error: FIXED_ERROR });
  }
};

/** POST /api/swaps/:barcode/taken — "I'll buy this instead". */
export const markSwapTaken: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
  const barcode = String(req.params.barcode ?? '').replace(/\D/g, '');
  const swapBarcode = String(req.body?.swapBarcode ?? '').replace(/\D/g, '');
  if (!/^\d{8,14}$/.test(barcode) || !/^\d{8,14}$/.test(swapBarcode)) {
    res.status(400).json({ error: 'Barcode must be 8 to 14 digits' });
    return;
  }
  if (!admin) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  try {
    await recordSwapTaken(admin, ownerId, barcode, swapBarcode);
    res.json({ ok: true });
  } catch (err) {
    console.error('Swap taken failed', err);
    res.status(502).json({ error: 'Could not save that swap, try again' });
  }
};

// Public product page data and its events. No auth: returns only the public
// allowlist — nothing about any user, no profile rules.

import type { RequestHandler } from 'express';
import type { ProductResult } from '../shared/product';
import { trafficLights, type LightBand, type LightNutrient } from '../shared/trafficLights';
import { lookupProduct } from './product';
import { admin } from './supabaseAdmin';

export interface PublicProduct {
  barcode: string;
  name: string;
  brand: string | null;
  size: string | null;
  kind: 'food' | 'cosmetic';
  isDrink: boolean;
  lights: { nutrient: LightNutrient; value: number; band: LightBand }[];
  contains: string | null;
  mayContain: string | null;
}

/** Exactly the fields the public page may show. Nothing about any user. */
export function buildPublicProduct(product: ProductResult): PublicProduct {
  const food = product.kind === 'food' ? product.food : undefined;
  return {
    barcode: product.barcode,
    name: product.name,
    brand: product.brand,
    size: product.size ?? null,
    kind: product.kind,
    isDrink: food?.isDrink ?? false,
    lights: food ? trafficLights(food) : [],
    contains: food?.allergenPanel ?? null,
    mayContain: food?.mayContain ?? null,
  };
}

const PUBLIC_EVENTS = new Set(['shared_page_view', 'shared_page_cta']);

/** GET /api/public/product/:barcode — no auth; served from product_cache when possible. */
export const publicProduct: RequestHandler = async (req, res) => {
  const barcode = String(req.params.barcode ?? '').replace(/\D/g, '');
  if (!/^\d{8,14}$/.test(barcode)) {
    res.status(400).json({ error: 'Barcode must be 8 to 14 digits' });
    return;
  }
  try {
    const product = await lookupProduct(barcode);
    if (!product) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.json(buildPublicProduct(product));
  } catch (err) {
    console.error('Public product failed', err);
    res.status(502).json({ error: 'Product database is unreachable' });
  }
};

/** POST /api/public/events — signed-out page views log with no owner. */
export const publicEvent: RequestHandler = async (req, res) => {
  const name = String(req.body?.name ?? '');
  if (!PUBLIC_EVENTS.has(name)) {
    res.status(400).json({ error: 'Unknown event' });
    return;
  }
  if (admin) {
    try {
      await admin.from('events').insert({ owner_id: null, name, source: null });
    } catch (err) {
      console.error('Public event failed', err);
    }
  }
  res.json({ ok: true });
};

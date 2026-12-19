import type { RequestHandler } from 'express';
import { rankSwaps, swapsAllowed, type RankedSwap, type SwapCandidate } from '../shared/swaps';
import type { HouseholdView } from '../shared/household';
import type { ProductResult } from '../shared/product';
import { lookupProduct, searchProducts } from './product';
import { evaluateForProfiles, loadProfiles, type AnyVerdict } from './scan';

const MAX_SWAPS = 6;

const SPONSORED_ENABLED = process.env.SPONSORED_ENABLED === 'true';
const SPONSORED_BARCODES = new Set(
  (process.env.SPONSORED_BARCODES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

interface SwapItem extends RankedSwap {
  headline: string;
  statuses: { label: string; status: RankedSwap['verdicts'][number] }[];
}

/** Evaluates each candidate for the same profiles and returns it with its household view. */
function evaluateCandidates(
  products: ProductResult[],
  profiles: Awaited<ReturnType<typeof loadProfiles>>,
): { candidate: SwapCandidate; view: HouseholdView<AnyVerdict> }[] {
  const out: { candidate: SwapCandidate; view: HouseholdView<AnyVerdict> }[] = [];
  for (const p of products) {
    const view = evaluateForProfiles(p, profiles);
    if (!view) continue;
    out.push({
      candidate: {
        barcode: p.barcode,
        name: p.name,
        brand: p.brand,
        imageUrl: p.imageUrl,
        verdicts: view.cards.map((c) => c.verdict.status),
        sponsored: SPONSORED_ENABLED && SPONSORED_BARCODES.has(p.barcode) ? true : undefined,
      },
      view,
    });
  }
  return out;
}

/** GET /api/swaps/:barcode — same-category products that qualify as swaps for the household. */
export const swapsForBarcode: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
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
    const profiles = await loadProfiles(ownerId);
    const original = evaluateForProfiles(product, profiles);
    if (profiles.length === 0 || !original) {
      res.json({ candidates: [], reason: 'no_profiles' });
      return;
    }

    const statuses = original.cards.map((c) => c.verdict.status);
    if (!swapsAllowed(statuses)) {
      // Brief section 6: swaps are blocked until the allergen panel is verified.
      res.json({ candidates: [], blocked: true });
      return;
    }

    // Search from the most specific category tag up, until enough candidates.
    const seen = new Set([barcode]);
    const found: ProductResult[] = [];
    for (const tag of [...(product.categories ?? [])].slice(-2).reverse()) {
      for (const p of await searchProducts(tag, product.kind)) {
        if (!seen.has(p.barcode)) {
          seen.add(p.barcode);
          found.push(p);
        }
      }
      if (found.length >= 10) break;
    }

    const evaluated = evaluateCandidates(found, profiles);
    const ranked = rankSwaps(statuses, evaluated.map((e) => e.candidate), {
      sponsoredEnabled: SPONSORED_ENABLED,
    });
    const byBarcode = new Map(evaluated.map((e) => [e.candidate.barcode, e.view]));
    const candidates: SwapItem[] = ranked.slice(0, MAX_SWAPS).map((r) => {
      const view = byBarcode.get(r.barcode)!;
      return {
        ...r,
        headline: view.headline,
        statuses: view.cards.map((c) => ({ label: c.label, status: c.verdict.status })),
      };
    });

    res.json({ candidates });
  } catch (err) {
    console.error('Swaps failed', err);
    res.status(502).json({ error: err instanceof Error ? err.message : 'Swaps failed' });
  }
};

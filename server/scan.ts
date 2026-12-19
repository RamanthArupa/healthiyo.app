import type { RequestHandler } from 'express';
import { evaluateFood, type FoodVerdict } from '../shared/foodVerdict';
import { evaluateCosmetic, type CosmeticVerdict } from '../shared/cosmeticsVerdict';
import { buildHousehold, type HouseholdView } from '../shared/household';
import { decideScanGate, scanRef, type GateDecision, type ScanGateResult } from '../shared/credits';
import { recordFirstScanIfFirst, recordGateOutcome } from './observability';
import { normalizeProfileData, type ProfileData } from '../shared/profile';
import type { ProductResult, ProductSource } from '../shared/product';
import { admin } from './supabaseAdmin';
import { lookupProduct } from './product';

export type AnyVerdict = FoodVerdict | CosmeticVerdict;

export interface LoadedProfile {
  id: string;
  label: string;
  data: ProfileData;
}

export async function loadProfiles(ownerId: string): Promise<LoadedProfile[]> {
  if (!admin) throw new Error('Server database is not configured');
  const { data, error } = await admin.from('profiles').select('id, label, data').eq('owner_id', ownerId).order('created_at');
  if (error) throw error;
  const out: LoadedProfile[] = [];
  for (const row of data ?? []) {
    const res = normalizeProfileData(row.data);
    if (res.ok) out.push({ id: row.id, label: row.label, data: res.data });
  }
  return out;
}

export function evaluateForProfiles(
  product: ProductResult,
  profiles: LoadedProfile[],
): HouseholdView<AnyVerdict> | null {
  return buildHousehold(profiles, (p) => {
    const profile = profiles.find((x) => x.id === p.id)!;
    if (product.kind === 'food' && product.food) return evaluateFood(product.food, profile.data);
    return evaluateCosmetic(product.ingredients, profile.data);
  });
}

export async function creditsBalanceFor(ownerId: string): Promise<number> {
  if (!admin) throw new Error('Server database is not configured');
  const { data, error } = await admin.rpc('credits_balance', { p_owner: ownerId });
  if (error) throw error;
  return Number(data ?? 0);
}

/** True when the owner already has a scan charge for this exact ref (same product, same hour). */
export async function refAlreadyPaid(ownerId: string, ref: string): Promise<boolean> {
  if (!admin) throw new Error('Server database is not configured');
  const { count, error } = await admin
    .from('credit_ledger')
    .select('ref', { count: 'exact', head: true })
    .eq('owner_id', ownerId)
    .eq('ref', ref)
    .eq('reason', 'scan');
  if (error) throw error;
  return Number(count ?? 0) > 0;
}

export async function gateFor(ownerId: string, ref: string, anyRed: boolean): Promise<GateDecision> {
  if (!admin) throw new Error('Server database is not configured');
  const { data, error } = await admin.rpc('scan_gate', { p_owner: ownerId, p_ref: ref });
  if (error) throw error;
  const gate = (data ?? { status: 'insufficient', balance: 0 }) as ScanGateResult;
  return decideScanGate(gate, anyRed);
}

export async function saveScans(
  ownerId: string,
  meta: { barcode: string | null; source: ProductSource; product: unknown },
  cards: { profileId: string; verdict: AnyVerdict }[],
): Promise<void> {
  if (!admin || cards.length === 0) return;
  // Written by the server, once per household, before the rows go in.
  await recordFirstScanIfFirst(ownerId);
  const rows = cards.map((c) => ({
    owner_id: ownerId,
    profile_id: c.profileId,
    barcode: meta.barcode,
    source: meta.source,
    product: meta.product,
    verdict: c.verdict,
  }));
  const { error } = await admin.from('scans').insert(rows);
  if (error) console.error('Failed to save scans', error);
}

/** POST /api/scan — looks up a barcode, computes the household verdict and gates it server-side. */
export const scanBarcode: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
  const barcode = String(req.body?.barcode ?? '').replace(/\D/g, '');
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
    if (profiles.length === 0) {
      res.json({
        barcode: product.barcode,
        product,
        gate: { unlocked: true, reason: 'no_profiles', balance: await creditsBalanceFor(ownerId) },
        household: null,
      });
      return;
    }

    const view = evaluateForProfiles(product, profiles);
    const anyRed = view?.cards.some((c) => c.verdict.status === 'red') ?? false;
    const gate = await gateFor(ownerId, scanRef(product.barcode), anyRed);

    if (!gate.unlocked) recordGateOutcome(ownerId, 'locked');
    else if (anyRed) recordGateOutcome(ownerId, 'free_red');

    if (gate.unlocked && view) {
      await saveScans(ownerId, { barcode: product.barcode, source: product.source, product }, view.cards);
    }

    res.json({
      barcode: product.barcode,
      // Locked: the product name only, with a prompt to buy a pack.
      product: gate.unlocked
        ? product
        : { barcode: product.barcode, name: product.name, brand: product.brand, kind: product.kind, source: product.source, ingredients: null },
      gate,
      household: gate.unlocked ? view : null,
    });
  } catch (err) {
    console.error('Scan failed', err);
    res.status(502).json({ error: err instanceof Error ? err.message : 'Scan failed' });
  }
};

/** GET /api/credits — grants sign-up and monthly credits idempotently and returns the balance. */
export const creditsBalance: RequestHandler = async (_req, res) => {
  try {
    const balance = await creditsBalanceFor(res.locals.userId);
    res.json({ balance });
  } catch (err) {
    console.error('Credits balance failed', err);
    res.status(503).json({ error: 'Credits are not available' });
  }
};

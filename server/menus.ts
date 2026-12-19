// Event menu endpoints. Writes are server-enforced (limits, attestation);
// the public read carries no owner data and is cached for 60 s.

import type { RequestHandler } from 'express';
import { ALLERGIES } from '../shared/profile';
import {
  MENUS_PER_DAY,
  canAddDish,
  decideMenuUnlock,
  isMenuExpired,
  publicMenuView,
  type MenuUnlockResult,
} from '../shared/menuCheck';
import { admin } from './supabaseAdmin';
import { recordGateOutcome } from './observability';
import { latestSnapshot, publishSnapshot } from './menuProviders';

/** Event menus expire 14 days after the event; standing/cycle menus expire after valid_to (null = never). */
export function isMenuGone(menu: { kind?: string | null; event_date?: string | null; valid_to?: string | null }, today: Date = new Date()): boolean {
  if (menu.kind && menu.kind !== 'event') {
    if (!menu.valid_to) return false;
    const end = new Date(`${menu.valid_to}T23:59:59Z`);
    return end.getTime() < today.getTime();
  }
  return menu.event_date ? isMenuExpired(menu.event_date, today) : false;
}

const SLUG_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function fail(): never {
  throw new Error('Server database is not configured');
}

function randomSlug(): string {
  let slug = '';
  for (let i = 0; i < 10; i++) slug += SLUG_ALPHABET[Math.floor(Math.random() * SLUG_ALPHABET.length)];
  return slug;
}

async function insertMenu(ownerId: string, values: Record<string, unknown>): Promise<{ id: string; slug: string }> {
  if (!admin) fail();
  // Retry on the (very unlikely) slug collision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await admin
      .from('event_menus')
      .insert({ ...values, owner_id: ownerId, slug: randomSlug() })
      .select('id, slug')
      .single();
    if (!error && data) return data;
    if (error && error.code !== '23505') throw error;
  }
  throw new Error('Could not create the menu, try again');
}

async function ownedMenu(ownerId: string, menuId: string) {
  if (!admin) fail();
  const { data, error } = await admin
    .from('event_menus')
    .select('id, slug, title, event_date, attested, published_at')
    .eq('id', menuId)
    .eq('owner_id', ownerId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** GET /api/menus — the organiser's own, non-expired menus with their dishes. */
export const listMenus: RequestHandler = async (_req, res) => {
  try {
    if (!admin) fail();
    const ownerId: string = res.locals.userId;
    const { data, error } = await admin
      .from('event_menus')
      .select('id, slug, title, event_date, venue_note, kitchen_note, attested, published_at, updated_at, menu_dishes(*)')
      .eq('owner_id', ownerId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const rows = (data ?? []).filter((m) => !isMenuExpired(m.event_date));
    res.json({
      menus: rows.map((m) => ({
        id: m.id,
        slug: m.slug,
        title: m.title,
        eventDate: m.event_date,
        venueNote: m.venue_note ?? '',
        kitchenNote: m.kitchen_note ?? '',
        attested: m.attested,
        publishedAt: m.published_at,
        updatedAt: m.updated_at,
        dishes: (m.menu_dishes ?? [])
          .slice()
          .sort((a: { position: number }, b: { position: number }) => a.position - b.position)
          .map((d: Record<string, unknown>) => ({
            name: d.name,
            ingredients: d.ingredients ?? '',
            contains: d.contains ?? [],
            mayContain: d.may_contain ?? [],
          })),
      })),
    });
  } catch (err) {
    console.error('List menus failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

/** POST /api/menus — saved accounts only, max 10 new menus per account per day. */
export const createMenu: RequestHandler = async (req, res) => {
  try {
    if (!admin) fail();
    const ownerId: string = res.locals.userId;
    if (res.locals.isAnonymous) {
      res.status(403).json({ error: 'Save your account to publish a menu' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const eventDate = typeof req.body?.eventDate === 'string' ? req.body.eventDate.trim() : '';
    const note = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 300) : '');
    if (title.length < 1 || title.length > 80) {
      res.status(400).json({ error: 'Title must be 1 to 80 characters' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || Number.isNaN(Date.parse(eventDate))) {
      res.status(400).json({ error: 'Give the event date as YYYY-MM-DD' });
      return;
    }

    const dayAgo = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { count, error: countError } = await admin
      .from('event_menus')
      .select('id', { count: 'exact', head: true })
      .eq('owner_id', ownerId)
      .gte('created_at', dayAgo);
    if (countError) throw countError;
    if ((count ?? 0) >= MENUS_PER_DAY) {
      res.status(429).json({ error: `You can create ${MENUS_PER_DAY} menus a day. Please try again tomorrow.` });
      return;
    }

    const menu = await insertMenu(ownerId, {
      title,
      event_date: eventDate,
      venue_note: note(req.body?.venueNote),
      kitchen_note: note(req.body?.kitchenNote),
    });
    res.status(201).json(menu);
  } catch (err) {
    console.error('Create menu failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

/** POST /api/menus/:id/dishes — max 60 dishes per menu. */
export const addDish: RequestHandler = async (req, res) => {
  try {
    if (!admin) fail();
    const ownerId: string = res.locals.userId;
    const menu = await ownedMenu(ownerId, String(req.params.id ?? ''));
    if (!menu) {
      res.status(404).json({ error: 'Menu not found' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const ingredients = typeof req.body?.ingredients === 'string' ? req.body.ingredients.trim().slice(0, 2000) : '';
    const keys = (v: unknown): string[] =>
      Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === 'string' && (ALLERGIES as readonly string[]).includes(k)))] : [];
    if (name.length < 1 || name.length > 80) {
      res.status(400).json({ error: 'Dish name must be 1 to 80 characters' });
      return;
    }

    const { count, error: countError } = await admin
      .from('menu_dishes')
      .select('id', { count: 'exact', head: true })
      .eq('menu_id', menu.id);
    if (countError) throw countError;
    if (!canAddDish(count ?? 0)) {
      res.status(429).json({ error: 'A menu can hold 60 dishes. Remove a dish first.' });
      return;
    }

    const { error } = await admin.from('menu_dishes').insert({
      menu_id: menu.id,
      position: (count ?? 0) + 1,
      name,
      ingredients,
      contains: keys(req.body?.contains),
      may_contain: keys(req.body?.mayContain),
    });
    if (error) throw error;
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error('Add dish failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

/** POST /api/menus/:id/publish — requires the attestation tick. */
export const publishMenu: RequestHandler = async (req, res) => {
  try {
    if (!admin) fail();
    const ownerId: string = res.locals.userId;
    const menu = await ownedMenu(ownerId, String(req.params.id ?? ''));
    if (!menu) {
      res.status(404).json({ error: 'Menu not found' });
      return;
    }
    if (req.body?.attested !== true) {
      res.status(400).json({ error: 'Tick "I listed what the kitchen told me" to publish' });
      return;
    }
    // Writes a new versioned snapshot (menu_versions) and marks the menu published.
    await publishSnapshot(menu.id, ownerId);
    res.json({ ok: true, slug: menu.slug });
  } catch (err) {
    console.error('Publish menu failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

/** DELETE /api/menus/:id */
export const deleteMenu: RequestHandler = async (req, res) => {
  try {
    if (!admin) fail();
    const ownerId: string = res.locals.userId;
    const { error } = await admin
      .from('event_menus')
      .delete()
      .eq('id', String(req.params.id ?? ''))
      .eq('owner_id', ownerId);
    if (error) throw error;
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete menu failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

/** GET /api/public/menu/:slug — public, cached 60 s, 404 after expiry. No owner data. */
export const publicMenu: RequestHandler = async (req, res) => {
  try {
    if (!admin) fail();
    const slug = String(req.params.slug ?? '');
    if (!/^[a-z0-9]{10}$/.test(slug)) {
      res.status(404).json({ error: 'Menu not found' });
      return;
    }
    const { data, error } = await admin
      .from('event_menus')
      .select('id, slug, title, event_date, venue_note, kitchen_note, updated_at, kind, valid_to, menu_dishes(*)')
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      res.status(404).json({ error: 'Menu not found' });
      return;
    }
    // Expired menus are gone: delete on sight (event menus only; standing menus are kept).
    if (isMenuGone(data)) {
      if (!data.kind || data.kind === 'event') await admin.from('event_menus').delete().eq('id', data.id);
      res.status(404).json({ error: 'Menu not found' });
      return;
    }
    res.set('Cache-Control', 'public, max-age=60');
    // Latest published snapshot when there is one; menus published before the
    // snapshot migration fall back to today's query.
    const snap = await latestSnapshot(data.id);
    if (snap) {
      res.json({ ...snap.snapshot, slug: data.slug, publishedAt: snap.publishedAt });
      return;
    }
    const dishes = (data.menu_dishes ?? [])
      .slice()
      .sort((a: { position: number }, b: { position: number }) => a.position - b.position);
    res.json(publicMenuView({ ...data, dishes }));
  } catch (err) {
    console.error('Public menu failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

/** POST /api/menu/:slug/unlock — 1 credit, once per household per menu. Anonymous guests allowed. */
export const unlockMenu: RequestHandler = async (req, res) => {
  try {
    if (!admin) fail();
    const ownerId: string = res.locals.userId;
    const slug = String(req.params.slug ?? '');
    const { data: menu, error } = await admin
      .from('event_menus')
      .select('id, event_date, kind, valid_to')
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw error;
    if (!menu || isMenuGone(menu)) {
      res.status(404).json({ error: 'Menu not found' });
      return;
    }
    recordGateOutcome(ownerId, 'qr_menu');
    const { data, error: gateError } = await admin.rpc('menu_unlock_gate', {
      p_owner: ownerId,
      p_menu: menu.id,
    });
    if (gateError) throw gateError;
    const result = (data ?? { status: 'insufficient', balance: 0 }) as MenuUnlockResult;
    const decision = decideMenuUnlock(result);
    res.status(decision.httpStatus).json({ status: result.status, balance: result.balance });
  } catch (err) {
    console.error('Menu unlock failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

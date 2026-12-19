// Menu providers (B2B preview): snapshot building/publishing and the provider
// API routes. Providers only ever see counts, never guest profiles or verdicts.

import type { RequestHandler } from 'express';
import { ALLERGIES } from '../shared/profile';
import {
  buildMenuSnapshot,
  computeDishAllergens,
  contentHash,
  hasAllergenMismatch,
  stricterAllergens,
  validateMenuImport,
  type CatalogIngredient,
  type LocationFlags,
  type MenuSnapshot,
  type ProviderInfo,
  type SnapshotDishInput,
} from '../shared/menuProvider';
import { admin } from './supabaseAdmin';

export const DEMO_SLUG = 'demomenu01';

const ALLERGY_KEYS = new Set<string>(ALLERGIES);

function slug(n = 10): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < n; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

// ---------------------------------------------------------------------------
// Snapshot building from the database
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

interface BuiltSnapshot {
  menu: Row;
  snapshot: MenuSnapshot;
  hash: string;
}

/** Builds the public snapshot for a menu from its current rows (personal or provider). */
export async function snapshotForMenu(menuId: string): Promise<BuiltSnapshot | null> {
  if (!admin) throw new Error('Server database is not configured');
  const { data: menu, error } = await admin.from('event_menus').select('*').eq('id', menuId).maybeSingle();
  if (error) throw error;
  if (!menu) return null;

  const { data: dishRows, error: dishError } = await admin
    .from('menu_dishes')
    .select('*')
    .eq('menu_id', menuId)
    .order('position', { ascending: true });
  if (dishError) throw dishError;

  let provider: ProviderInfo | null = null;
  let location: LocationFlags = {};
  if (menu.provider_id) {
    const { data: p } = await admin
      .from('providers')
      .select('name, kind, city, verified, is_demo')
      .eq('id', menu.provider_id)
      .maybeSingle();
    if (p) provider = { name: p.name, kind: p.kind, city: p.city ?? null, verified: Boolean(p.verified), is_demo: Boolean(p.is_demo) };
  }
  if (menu.location_id) {
    const { data: loc } = await admin.from('provider_locations').select('*').eq('id', menu.location_id).maybeSingle();
    if (loc) {
      location = {
        name: loc.name,
        shared_fryer: loc.shared_fryer,
        nuts_in_kitchen: loc.nuts_in_kitchen,
        sesame_in_kitchen: loc.sesame_in_kitchen,
        gluten_free_area: loc.gluten_free_area,
        kitchen_note: loc.kitchen_note ?? null,
      };
    }
  } else {
    location = { name: menu.venue_note || null, kitchen_note: menu.kitchen_note || null };
  }

  // Provider dish library details (computed allergens, shared fryer, removable parts).
  const pdIds = [...new Set((dishRows ?? []).map((d: Row) => d.provider_dish_id).filter(Boolean) as string[])];
  const pdById = new Map<string, Row>();
  const removableMap = new Map<string, string[]>();
  if (pdIds.length > 0) {
    const { data: pdRows } = await admin
      .from('provider_dishes')
      .select('id, course, uses_shared_fryer, declared_may_contain, computed_contains')
      .in('id', pdIds);
    for (const r of pdRows ?? []) pdById.set(r.id, r);

    const { data: comps } = await admin
      .from('dish_components')
      .select('dish_id, ingredient_id, free_text, removable_on_request')
      .in('dish_id', pdIds)
      .eq('removable_on_request', true);
    const ingIds = [...new Set((comps ?? []).map((c: Row) => c.ingredient_id).filter(Boolean) as string[])];
    const ingName = new Map<string, string>();
    if (ingIds.length > 0) {
      const { data: ings } = await admin.from('ingredient_catalog').select('id, name').in('id', ingIds);
      for (const i of ings ?? []) ingName.set(i.id, i.name);
    }
    for (const c of comps ?? []) {
      const name = (c.ingredient_id ? ingName.get(c.ingredient_id) : c.free_text) ?? '';
      if (!name) continue;
      const list = removableNamesFor(removableMap, c.dish_id);
      list.push(name);
    }
  }

  const dishes: SnapshotDishInput[] = (dishRows ?? []).map((d: Row) => {
    const pd = d.provider_dish_id ? pdById.get(d.provider_dish_id as string) : undefined;
    const declared = { contains: (d.contains as string[]) ?? [], mayContain: (d.may_contain as string[]) ?? [] };
    const computed = pd
      ? { contains: (pd.computed_contains as string[]) ?? [], mayContain: (pd.declared_may_contain as string[]) ?? [] }
      : { contains: [], mayContain: [] };
    const merged = pd ? stricterAllergensOrDeclared(declared, computed) : declared;
    return {
      section: (d.section as string | null) ?? 'Menu',
      name: d.name as string,
      description: (d.description as string | null) ?? null,
      course: (pd?.course as string | null) ?? null,
      ingredients_text: (d.ingredients as string | null) ?? null,
      contains: merged.contains,
      may_contain: merged.mayContain,
      diet_tags: (d.diet_tags as string[] | null) ?? [],
      serving_g: (d.serving_g as number | null) ?? null,
      kcal_per_serving: (d.kcal_per_serving as number | null) ?? null,
      cross_contact_note: (d.cross_contact_note as string | null) ?? null,
      can_be_made_without: d.provider_dish_id ? removableMap.get(d.provider_dish_id as string) ?? [] : [],
      uses_shared_fryer: Boolean(pd?.uses_shared_fryer),
    };
  });

  const snapshot = buildMenuSnapshot(
    {
      title: menu.title,
      version: Math.max(1, Number(menu.current_version ?? 0)),
      updated_at: menu.updated_at ?? new Date().toISOString(),
      language: menu.language ?? 'en',
    },
    dishes,
    location,
    provider,
  );
  const hash = await contentHash(snapshot);
  return { menu, snapshot, hash };
}

function removableNamesFor(map: Map<string, string[]>, dishId: string): string[] {
  let list = map.get(dishId);
  if (!list) {
    list = [];
    map.set(dishId, list);
  }
  return list;
}

function stricterAllergensOrDeclared(
  declared: { contains: string[]; mayContain: string[] },
  computed: { contains: string[]; mayContain: string[] },
) {
  return stricterAllergens(declared, computed);
}

/** Writes a new menu_versions row for a menu and marks it published. Returns the new version. */
export async function publishSnapshot(menuId: string, attestedBy: string | null): Promise<{ version: number; slug: string } | null> {
  if (!admin) throw new Error('Server database is not configured');
  const built = await snapshotForMenu(menuId);
  if (!built) return null;
  const version = Math.max(1, Number(built.menu.current_version ?? 0) + 1);
  const snapshot = { ...built.snapshot, version };
  const hash = await contentHash(snapshot);
  const now = new Date().toISOString();
  const { error } = await admin.from('menu_versions').upsert(
    {
      menu_id: menuId,
      version,
      snapshot,
      content_hash: hash,
      attested_by: attestedBy,
      attested_at: now,
      published_at: now,
    },
    { onConflict: 'menu_id,version', ignoreDuplicates: true },
  );
  if (error) throw error;
  const { error: updError } = await admin
    .from('event_menus')
    .update({ current_version: version, status: 'published', published_at: now, attested: true })
    .eq('id', menuId);
  if (updError) throw updError;
  return { version, slug: built.menu.slug as string };
}

/** Latest published snapshot for a menu, if any. */
export async function latestSnapshot(menuId: string): Promise<{ snapshot: MenuSnapshot; publishedAt: string } | null> {
  if (!admin) return null;
  const { data, error } = await admin
    .from('menu_versions')
    .select('snapshot, published_at')
    .eq('menu_id', menuId)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return { snapshot: data.snapshot as MenuSnapshot, publishedAt: data.published_at as string };
}

/** Server start-up step: gives the seeded demo menu its version-1 snapshot if missing. */
export async function ensureDemoMenuSnapshot(): Promise<void> {
  if (!admin) return;
  const { data: menu } = await admin.from('event_menus').select('id, current_version').eq('slug', DEMO_SLUG).maybeSingle();
  if (!menu) return;
  const { count } = await admin.from('menu_versions').select('menu_id', { count: 'exact', head: true }).eq('menu_id', menu.id);
  if ((count ?? 0) > 0) return;
  await publishSnapshot(menu.id, null);
}

// ---------------------------------------------------------------------------
// Provider API (requireUser + provider role checks)
// ---------------------------------------------------------------------------

async function memberRole(userId: string, providerId: string): Promise<string | null> {
  if (!admin) return null;
  const { data } = await admin
    .from('provider_members')
    .select('role')
    .eq('provider_id', providerId)
    .eq('user_id', userId)
    .maybeSingle();
  return (data?.role as string | undefined) ?? null;
}

const ROLE_RANK: Record<string, number> = { viewer: 1, editor: 2, owner: 3 };

async function requireRole(res: Parameters<RequestHandler>[1], providerId: string, minRole: 'viewer' | 'editor' | 'owner'): Promise<boolean> {
  const role = await memberRole(res.locals.userId, providerId);
  if (!role || (ROLE_RANK[role] ?? 0) < ROLE_RANK[minRole]) {
    res.status(403).json({ error: 'You do not have access to this provider' });
    return false;
  }
  return true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validKeys(v: unknown): string[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const k of v) {
    if (typeof k !== 'string' || !ALLERGY_KEYS.has(k)) return null;
    out.push(k);
  }
  return [...new Set(out)];
}

/** GET /api/provider/:providerId/dishes — the provider's dish library. */
export const listProviderDishes: RequestHandler = async (req, res) => {
  try {
    if (!admin) throw new Error('Server database is not configured');
    const providerId = String(req.params.providerId ?? '');
    if (!UUID.test(providerId)) {
      res.status(400).json({ error: 'Invalid provider id' });
      return;
    }
    if (!(await requireRole(res, providerId, 'viewer'))) return;
    const { data, error } = await admin.from('provider_dishes').select('*').eq('provider_id', providerId).order('name');
    if (error) throw error;
    res.json({ dishes: data ?? [] });
  } catch (err) {
    console.error('List provider dishes failed', err);
    res.status(503).json({ error: 'Provider dishes are not available right now' });
  }
};

/** POST /api/provider/:providerId/dishes — adds a dish, computing allergens from its components. */
export const createProviderDish: RequestHandler = async (req, res) => {
  try {
    if (!admin) throw new Error('Server database is not configured');
    const providerId = String(req.params.providerId ?? '');
    if (!UUID.test(providerId)) {
      res.status(400).json({ error: 'Invalid provider id' });
      return;
    }
    if (!(await requireRole(res, providerId, 'editor'))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 1 || name.length > 80) {
      res.status(400).json({ error: 'Dish name must be 1 to 80 characters' });
      return;
    }
    const declaredContains = validKeys(body.declared_contains);
    const declaredMay = validKeys(body.declared_may_contain);
    if (!declaredContains || !declaredMay) {
      res.status(400).json({ error: 'Unknown allergen key' });
      return;
    }
    const components = Array.isArray(body.components) ? (body.components as Record<string, unknown>[]) : [];
    const { data: catalog } = await admin
      .from('ingredient_catalog')
      .select('id, name, contains, may_contain')
      .or(`provider_id.is.null,provider_id.eq.${providerId}`);
    const computed = computeDishAllergens(
      components.map((c) => ({
        ingredient_id: typeof c.ingredient_id === 'string' ? c.ingredient_id : null,
        free_text: typeof c.free_text === 'string' ? c.free_text : null,
        removable_on_request: c.removable_on_request === true,
      })),
      (catalog ?? []) as CatalogIngredient[],
    );
    const { data, error } = await admin
      .from('provider_dishes')
      .insert({
        provider_id: providerId,
        name,
        description: typeof body.description === 'string' ? body.description.slice(0, 300) : null,
        course: typeof body.course === 'string' ? body.course : null,
        serving_g: typeof body.serving_g === 'number' ? body.serving_g : null,
        kcal_per_serving: typeof body.kcal_per_serving === 'number' ? body.kcal_per_serving : null,
        uses_shared_fryer: body.uses_shared_fryer === true,
        diet_tags: Array.isArray(body.diet_tags) ? body.diet_tags : [],
        ingredients_text: typeof body.ingredients_text === 'string' ? body.ingredients_text.slice(0, 2000) : null,
        declared_contains: declaredContains,
        declared_may_contain: declaredMay,
        computed_contains: computed.contains,
        allergen_mismatch: hasAllergenMismatch(computed.contains, declaredContains),
      })
      .select('id')
      .single();
    if (error) throw error;
    res.status(201).json({ id: data.id, computed_contains: computed.contains });
  } catch (err) {
    console.error('Create provider dish failed', err);
    res.status(503).json({ error: 'Provider dishes are not available right now' });
  }
};

export interface ImportResult {
  status: number;
  body: unknown;
}

/** Core of the import route, split out for tests: validates the JSON and creates a DRAFT only. */
export async function importMenuDraft(db: unknown, providerId: string, raw: unknown): Promise<ImportResult> {
  const parsed = validateMenuImport(raw);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };
  const client = db as {
    from(table: string): {
      select(cols: string): { eq(c: string, v: unknown): { eq(c: string, v: unknown): PromiseLike<{ data: Row | null }> } };
      insert(row: Row | Row[]): { select(cols: string): { single(): PromiseLike<{ data: Row | null; error: { message: string } | null }> } } & PromiseLike<{ error: { message: string } | null }>;
    };
  };
  const doc = parsed.value;

  // Reuse the provider's location with the same name, or create it.
  let locationId: string | null = null;
  if (doc.location.name) {
    const { data: existing } = await client.from('provider_locations').select('id').eq('provider_id', providerId).eq('name', doc.location.name);
    const found = Array.isArray(existing) ? (existing[0] as Row | undefined) : (existing as Row | null);
    if (found?.id) locationId = String(found.id);
    else {
      const ins = await client.from('provider_locations').insert({
        provider_id: providerId,
        name: doc.location.name,
        shared_fryer: doc.location.shared_fryer === true,
        nuts_in_kitchen: doc.location.nuts_in_kitchen === true,
        sesame_in_kitchen: doc.location.sesame_in_kitchen === true,
        gluten_free_area: doc.location.gluten_free_area === true,
        kitchen_note: doc.location.kitchen_note ?? null,
      }).select('id').single();
      locationId = ins.data?.id ? String(ins.data.id) : null;
    }
  }

  const menuInsert = await client.from('event_menus').insert({
    owner_id: null,
    provider_id: providerId,
    location_id: locationId,
    slug: slug(),
    title: doc.title,
    kind: 'standing',
    status: 'draft',
    language: doc.language,
    event_date: null,
    venue_note: doc.location.name ?? '',
    kitchen_note: doc.location.kitchen_note ?? '',
    current_version: 0,
  }).select('id, slug').single();
  if (menuInsert.error || !menuInsert.data) return { status: 503, body: { error: 'Could not create the menu' } };
  const menuId = String(menuInsert.data.id);

  const rows = doc.dishes.map((d, i) => ({
    menu_id: menuId,
    position: i + 1,
    name: d.name,
    ingredients: d.ingredients_text ?? '',
    contains: d.contains,
    may_contain: d.may_contain,
    section: d.section,
    description: d.description ?? null,
    diet_tags: d.diet_tags ?? [],
    serving_g: d.serving_g ?? null,
    kcal_per_serving: d.kcal_per_serving ?? null,
    price_minor: d.price_minor ?? null,
    currency: d.currency ?? null,
    cross_contact_note: d.cross_contact_note ?? null,
  }));
  const dishInsert = await client.from('menu_dishes').insert(rows);
  if (dishInsert.error) return { status: 503, body: { error: 'Could not add the dishes' } };

  // Never published here: the menu stays a draft until the publish route with attestation.
  return { status: 201, body: { menuId, slug: menuInsert.data.slug, status: 'draft' } };
}

/** POST /api/provider/:providerId/menus/import — accepts healthiyo-menu/v1 JSON, creates a DRAFT. */
export const importProviderMenu: RequestHandler = async (req, res) => {
  try {
    if (!admin) throw new Error('Server database is not configured');
    const providerId = String(req.params.providerId ?? '');
    if (!UUID.test(providerId)) {
      res.status(400).json({ error: 'Invalid provider id' });
      return;
    }
    if (!(await requireRole(res, providerId, 'editor'))) return;
    const result = await importMenuDraft(admin, providerId, req.body?.menu ?? req.body);
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('Import provider menu failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

/** POST /api/provider/:providerId/menus/:menuId/publish — requires attestation text and editor/owner role. */
export const publishProviderMenu: RequestHandler = async (req, res) => {
  try {
    if (!admin) throw new Error('Server database is not configured');
    const providerId = String(req.params.providerId ?? '');
    const menuId = String(req.params.menuId ?? '');
    if (!UUID.test(providerId) || !UUID.test(menuId)) {
      res.status(400).json({ error: 'Invalid id' });
      return;
    }
    if (!(await requireRole(res, providerId, 'editor'))) return;
    const attestation = typeof req.body?.attestation === 'string' ? req.body.attestation.trim() : '';
    if (attestation.length < 10) {
      res.status(400).json({ error: 'An attestation is required to publish' });
      return;
    }
    const { data: menu } = await admin.from('event_menus').select('id, provider_id').eq('id', menuId).maybeSingle();
    if (!menu || menu.provider_id !== providerId) {
      res.status(404).json({ error: 'Menu not found' });
      return;
    }
    const published = await publishSnapshot(menuId, res.locals.userId);
    res.json({ ok: true, ...published, attestation });
  } catch (err) {
    console.error('Publish provider menu failed', err);
    res.status(503).json({ error: 'Menus are not available right now' });
  }
};

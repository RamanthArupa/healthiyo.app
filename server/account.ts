// Account controls: delete account, data export, history deletion.
// Scans and the ledger are server-written, so deletions go through here.

import type { RequestHandler } from 'express';
import { admin } from './supabaseAdmin';

// Minimal structural types over the parts of the Supabase admin client used
// here, so unit tests can pass a plain fake (server/account.test.ts).
export interface RowSet<T> {
  data: T[] | null;
  error: { message: string } | null;
}

export interface Builder<T> extends PromiseLike<RowSet<T>> {
  eq(column: string, value: unknown): Builder<T>;
  in(column: string, values: unknown[]): Builder<T>;
  order(column: string, opts: { ascending: boolean }): Builder<T>;
  limit(n: number): Builder<T>;
}

export interface DbLike {
  from(table: string): {
    select(columns: string): Builder<Record<string, unknown>>;
    delete(): Builder<never>;
  };
  storage: {
    from(bucket: string): {
      list(path: string, opts?: { limit?: number; offset?: number }): PromiseLike<RowSet<{ name: string }>>;
      remove(paths: string[]): PromiseLike<RowSet<never>>;
    };
  };
}

export interface AuthAdminLike {
  auth: { admin: { deleteUser(id: string): PromiseLike<{ error: { message: string } | null }> } };
}

async function rows<T>(query: Builder<T>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? [];
}

export interface ExportData {
  exportedAt: string;
  /** Account display name (never a token or id). */
  name: string | null;
  profiles: Record<string, unknown>[];
  scans: { date: unknown; barcode: unknown; name: string | null; verdict: unknown }[];
  reactions: Record<string, unknown>[];
  creditLedger: Record<string, unknown>[];
  paymentOrders: Record<string, unknown>[];
  eventMenus: (Record<string, unknown> & { dishes: Record<string, unknown>[] })[];
}

/** Everything this user owns, in one JSON-serialisable object. Photos, model-call internals and other users' rows are never included. */
export async function buildExport(db: DbLike, userId: string, name: string | null = null): Promise<ExportData> {
  const profiles = await rows(
    db.from('profiles').select('label, data, is_self, created_at').eq('owner_id', userId).order('created_at', { ascending: true }),
  );
  const scanRows = await rows(
    db.from('scans')
      .select('created_at, barcode, product, verdict')
      .eq('owner_id', userId)
      .order('created_at', { ascending: true })
      .limit(5000),
  );
  const scans = scanRows.map((s) => ({
    date: s.created_at,
    barcode: s.barcode ?? null,
    name: (s.product as { name?: string } | null)?.name ?? null,
    verdict: s.verdict ?? null,
  }));
  const reactions = await rows(
    db.from('reactions')
      .select('profile_id, food_name, source, barcode, ingredients, kinds, hours_after, occurred_on, note, created_at')
      .eq('owner_id', userId)
      .order('created_at', { ascending: true })
      .limit(5000),
  );
  // No Razorpay secrets or signatures are stored, but only safe columns are exported anyway.
  const paymentOrders = await rows(
    db.from('payment_orders')
      .select('order_id, pack_id, credits, amount, currency, status, created_at')
      .eq('owner_id', userId)
      .order('created_at', { ascending: true })
      .limit(1000),
  );
  const creditLedger = await rows(
    db.from('credit_ledger').select('delta, reason, ref, created_at').eq('owner_id', userId).order('created_at', { ascending: true }).limit(10000),
  );
  const menus = await rows(
    db.from('event_menus')
      .select('id, title, event_date, venue_note, kitchen_note, published_at, created_at')
      .eq('owner_id', userId)
      .order('created_at', { ascending: true })
      .limit(500),
  );
  const menuIds = menus.map((m) => m.id);
  const dishRows =
    menuIds.length > 0
      ? await rows(
          db.from('menu_dishes')
            .select('menu_id, position, name, ingredients, contains, may_contain')
            .in('menu_id', menuIds)
            .order('menu_id', { ascending: true })
            .order('position', { ascending: true })
            .limit(60 * menuIds.length),
        )
      : [];

  return {
    exportedAt: new Date().toISOString(),
    name,
    profiles,
    scans,
    reactions,
    creditLedger,
    paymentOrders,
    eventMenus: menus.map((m) => ({
      ...m,
      dishes: dishRows.filter((d) => d.menu_id === m.id),
    })),
  };
}

export interface DeleteSummary {
  photosRemoved: number;
}

/** Removes every photo object under the user's folder first (paged), then the user row — every table cascades on auth.users delete. */
export async function deleteAccountData(db: DbLike, auth: AuthAdminLike, userId: string): Promise<DeleteSummary> {
  const bucket = db.storage.from('photos');
  const paths: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await bucket.list(`${userId}/`, { limit: 100, offset });
    if (error) throw new Error(error.message);
    const objects = data ?? [];
    for (const o of objects) paths.push(`${userId}/${o.name}`);
    if (objects.length < 100) break;
  }
  if (paths.length > 0) {
    const { error } = await bucket.remove(paths);
    if (error) throw new Error(error.message);
  }
  const { error } = await auth.auth.admin.deleteUser(userId);
  if (error) throw new Error(error.message);
  return { photosRemoved: paths.length };
}

const noAuth = (res: { locals: { userId?: string } }): boolean => !res.locals.userId;

/** GET /api/account/export — one JSON file with this user's data. */
export const exportAccount: RequestHandler = async (_req, res) => {
  if (noAuth(res)) {
    res.status(401).json({ error: 'Missing access token' });
    return;
  }
  if (!admin) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  try {
    let name: string | null = null;
    try {
      const { data: u } = await admin.auth.admin.getUserById(res.locals.userId);
      const meta = (u?.user?.user_metadata ?? {}) as { display_name?: string; full_name?: string };
      name = (meta.display_name || meta.full_name || '').trim() || null;
    } catch {
      name = null;
    }
    const data = await buildExport(admin as unknown as DbLike, res.locals.userId, name);
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="healthiyo-export-${date}.json"`);
    res.type('application/json').send(JSON.stringify(data, null, 2));
  } catch {
    res.status(502).json({ error: 'Could not build the export, try again' });
  }
};

/** DELETE /api/account — removes photos, then the user (tables cascade). No user id is ever logged. */
export const deleteAccount: RequestHandler = async (_req, res) => {
  if (noAuth(res)) {
    res.status(401).json({ error: 'Missing access token' });
    return;
  }
  if (!admin) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  try {
    await deleteAccountData(admin as unknown as DbLike, admin as unknown as AuthAdminLike, res.locals.userId);
    console.info('account_deleted');
    res.json({ deleted: true });
  } catch {
    console.error('account_delete_failed');
    res.status(502).json({ error: 'Could not delete the account, try again' });
  }
};

/** DELETE /api/scans/:id — one scan row (credits are not refunded). */
export const deleteScan: RequestHandler = async (req, res) => {
  if (noAuth(res)) {
    res.status(401).json({ error: 'Missing access token' });
    return;
  }
  if (!admin) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  try {
    const { error } = await admin.from('scans').delete().eq('id', String(req.params.id ?? '')).eq('owner_id', res.locals.userId);
    if (error) throw new Error(error.message);
    res.json({ deleted: true });
  } catch {
    res.status(502).json({ error: 'Could not delete that scan' });
  }
};

/** DELETE /api/reactions/:id — one reaction row. */
export const deleteReaction: RequestHandler = async (req, res) => {
  if (noAuth(res)) {
    res.status(401).json({ error: 'Missing access token' });
    return;
  }
  if (!admin) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  try {
    const { error } = await admin.from('reactions').delete().eq('id', String(req.params.id ?? '')).eq('owner_id', res.locals.userId);
    if (error) throw new Error(error.message);
    res.json({ deleted: true });
  } catch {
    res.status(502).json({ error: 'Could not delete that reaction' });
  }
};

/** DELETE /api/history — every scan and reaction for this user. Credits are not refunded. */
export const clearHistory: RequestHandler = async (_req, res) => {
  if (noAuth(res)) {
    res.status(401).json({ error: 'Missing access token' });
    return;
  }
  if (!admin) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  try {
    const ownerId = res.locals.userId;
    const scanErr = (await admin.from('scans').delete().eq('owner_id', ownerId)).error;
    if (scanErr) throw new Error(scanErr.message);
    const reactionErr = (await admin.from('reactions').delete().eq('owner_id', ownerId)).error;
    if (reactionErr) throw new Error(reactionErr.message);
    res.json({ cleared: true });
  } catch {
    res.status(502).json({ error: 'Could not clear the history' });
  }
};

// Admin-only observability API. Aggregates only: no names, emails, profile labels/JSON, ingredients, photos or free text ever leave these routes.
// labels/JSON, ingredients, photos or free text ever leave these routes.

import type { RequestHandler } from 'express';
import { kAnon, isSuppressed, pctText } from '../shared/analytics';
import { admin } from './supabaseAdmin';
import { routeTemplate } from './observability';

/**
 * requireAdmin (use after requireUser): app_metadata.role === 'admin' on the
 * verified user, never anonymous. 403 otherwise. Every admin call is audited.
 */
export const requireAdmin: RequestHandler = async (req, res, next) => {
  const userId: string | undefined = res.locals.userId;
  if (!userId || res.locals.isAnonymous === true) {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  if (!admin) {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  try {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    const user = data?.user;
    const role = (user?.app_metadata as { role?: string } | undefined)?.role;
    if (error || !user || user.is_anonymous === true || role !== 'admin') {
      res.status(403).json({ error: 'Admin access required' });
      return;
    }
    const db = admin;
    void (async () => {
      try {
        await db.from('admin_audit').insert({ admin_id: userId, route: routeTemplate(req.path) });
      } catch {
        // audit failure must not block the call
      }
    })();
    next();
  } catch {
    res.status(403).json({ error: 'Admin access required' });
  }
};

function rangeFor(range: string | undefined): { from: Date; to: Date } {
  const to = new Date();
  const days = range === 'today' ? 1 : range === '28d' ? 28 : 7;
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  if (range === 'today') from.setUTCHours(0, 0, 0, 0);
  return { from, to };
}

type RpcResult = unknown;

async function rpc(fn: string, from: Date, to: Date): Promise<RpcResult> {
  if (!admin) throw new Error('not configured');
  const { data, error } = await admin.rpc(fn, { p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) throw new Error(error.message);
  return data;
}

interface Funnel {
  app_open: number;
  profile_created: number;
  first_scan: number;
  account_saved: number;
  purchase: number;
}

/** Builds the dashboard payload (aggregates only), applying k-anonymity. */
export async function buildDashboard(range: string | undefined) {
  if (!admin) throw new Error('not configured');
  const { from, to } = rangeFor(range);
  try {
    await admin.rpc('admin_refresh_menu_metrics');
  } catch {
    // metrics refresh is best-effort
  }

  const [kpisRaw, scansDaily, verdictMix, routing, funnelRaw, cohortsRaw, errors, credits] = await Promise.all([
    rpc('admin_kpis', from, to) as Promise<Record<string, { value: number; prev: number }>>,
    rpc('admin_scans_daily', from, to) as Promise<{ day: string; barcode: number; label: number }[]>,
    rpc('admin_verdict_mix', from, to) as Promise<{ status: string; count: number }[]>,
    rpc('admin_routing', from, to) as Promise<{ rows: unknown[]; escalation_recent: number }>,
    rpc('admin_funnel', from, to) as Promise<Funnel>,
    rpc('admin_cohorts', from, to) as Promise<{ week: string; households: number; week2: number; week3: number }[]>,
    rpc('admin_errors', from, to) as Promise<unknown[]>,
    rpc('admin_credits', from, to) as Promise<Record<string, unknown>>,
  ]);

  // Household counts under 5 show as "<5".
  const kpis: Record<string, { value: string | number; prev: string | number }> = {};
  for (const [key, v] of Object.entries(kpisRaw ?? {})) {
    if (key === 'household_scans' || key === 'active_households') {
      kpis[key] = { value: kAnon(v.value), prev: kAnon(v.prev) };
    } else {
      kpis[key] = { value: v.value, prev: v.prev };
    }
  }

  const funnel = Object.fromEntries(
    Object.entries(funnelRaw ?? {}).map(([k, v]) => [k, kAnon(Number(v))]),
  ) as Record<keyof Funnel, string>;

  const cohorts = (cohortsRaw ?? []).map((c) => {
    if (isSuppressed(c.households)) {
      return { week: c.week, households: '<5', week2: '<5', week3: '<5' };
    }
    return { week: c.week, households: kAnon(c.households), week2: pctText(c.week2, c.households), week3: pctText(c.week3, c.households) };
  });

  const { data: menuRows } = await admin
    .from('menu_metrics_daily')
    .select('day, views, unlocks, qr_scans')
    .gte('day', from.toISOString().slice(0, 10))
    .order('day');
  const menus = ((menuRows ?? []) as { day: string; views: number; unlocks: number; qr_scans: number }[]).reduce(
    (acc, r) => ({
      views: acc.views + r.views,
      unlocks: acc.unlocks + r.unlocks,
      qr_scans: acc.qr_scans + r.qr_scans,
    }),
    { views: 0, unlocks: 0, qr_scans: 0 },
  );

  return {
    range: range ?? '7d',
    from: from.toISOString(),
    to: to.toISOString(),
    kpis,
    scans_daily: scansDaily ?? [],
    verdict_mix: verdictMix ?? [],
    routing: routing ?? { rows: [], escalation_recent: 0 },
    funnel,
    cohorts,
    errors: errors ?? [],
    credits: credits ?? {},
    menus,
  };
}

export const adminDashboard: RequestHandler = async (req, res) => {
  try {
    const payload = await buildDashboard(typeof req.query.range === 'string' ? req.query.range : '7d');
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  } catch (err) {
    console.error('Admin dashboard failed', err);
    res.status(502).json({ error: 'Could not load the dashboard' });
  }
};

/** GET /api/admin/export.csv — the aggregates as CSV (no row-level data). */
export const adminExportCsv: RequestHandler = async (req, res) => {
  try {
    const d = await buildDashboard(typeof req.query.range === 'string' ? req.query.range : '7d');
    const lines: string[] = ['section,key,value'];
    const esc = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
    for (const [k, v] of Object.entries(d.kpis)) lines.push(['kpi', k, `${v.value}`].map(esc).join(','));
    for (const row of d.scans_daily) lines.push(['scans_daily', row.day, `barcode=${row.barcode};label=${row.label}`].map(esc).join(','));
    for (const row of d.verdict_mix) lines.push(['verdict_mix', row.status, row.count].map(esc).join(','));
    for (const [k, v] of Object.entries(d.funnel)) lines.push(['funnel', k, v].map(esc).join(','));
    for (const row of d.cohorts) lines.push(['cohort', row.week, `households=${row.households};week2=${row.week2};week3=${row.week3}`].map(esc).join(','));
    for (const [k, v] of Object.entries(d.credits)) lines.push(['credits', k, JSON.stringify(v)].map(esc).join(','));
    lines.push(['menus', 'views', d.menus.views].map(esc).join(','));
    lines.push(['menus', 'unlocks', d.menus.unlocks].map(esc).join(','));
    lines.push(['menus', 'qr_scans', d.menus.qr_scans].map(esc).join(','));
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="healthiyo-admin-${date}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/csv').send(lines.join('\n'));
  } catch (err) {
    console.error('Admin CSV failed', err);
    res.status(502).json({ error: 'Could not build the CSV' });
  }
};

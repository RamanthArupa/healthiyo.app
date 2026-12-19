// GET /api/account/export.pdf — a PDF report of this user's own data
// (pdfkit, server-side). Never includes label photos, tokens, other users'
// rows, model internals or payment signatures.

import type { RequestHandler, Response } from 'express';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { creditReasonWords } from '../shared/credits';
import { STATUS_WORDS, STRICTNESS } from '../shared/household';
import type { VerdictStatus } from '../shared/foodVerdict';
import { AGE_BAND_LABELS, ALLERGY_LABELS, CONDITION_LABELS, DIET_LABELS, SEX_LABELS, type ProfileData } from '../shared/profile';
import { REACTION_KIND_LABELS, type ReactionKind } from '../shared/reactions';
import { admin } from './supabaseAdmin';
import type { Builder, DbLike } from './account';

// Resolved from this module's URL so it works in dev (tsx) and on Render.
const FONT_REGULAR = fileURLToPath(new URL('./assets/fonts/Inter-Regular.ttf', import.meta.url));
const FONT_SEMIBOLD = fileURLToPath(new URL('./assets/fonts/Inter-SemiBold.ttf', import.meta.url));
const LOCKUP_PATH = fileURLToPath(new URL('../public/brand/lockup.png', import.meta.url));
const HAS_FONTS = fs.existsSync(FONT_REGULAR) && fs.existsSync(FONT_SEMIBOLD);

const PAGE_MARGIN = 56.7; // 20 mm on A4
const COLOR = {
  ink: '#0E1B2E',
  muted: '#4A5A70',
  line: '#E3E9F1',
  blue: '#006BDD',
  red: '#C62828',
  amber: '#B45309',
  green: '#15803D',
  soft: '#F5F8FC',
};

const VERDICT_COLOR: Record<string, string> = {
  red: COLOR.red,
  amber: COLOR.amber,
  green: COLOR.green,
  no_data: '#6B7280',
  cant_verify: '#6B7280',
  mismatch: '#6B7280',
};

type Row = Record<string, unknown>;

async function rows<T>(q: Builder<T>): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

export interface PdfData {
  name: string | null;
  email: string | null;
  exportedAt: Date;
  profiles: { id: string; label: string; data: ProfileData; is_self: boolean }[];
  scans: { created_at: string; barcode: string | null; source: string; product: { name?: string } | null; verdict: { status?: string; reason?: string } | null; profile_id: string }[];
  reactions: { occurred_on: string; profile_id: string; food_name: string; kinds: string[]; hours_after: number | null; ingredients: string[]; note: string | null }[];
  ledger: { created_at: string; delta: number; reason: string }[];
  menus: { title: string; slug: string; date: string | null; dishes: number }[];
}

/** Loads only this user's rows (every query filters by owner_id). */
export async function loadPdfData(db: DbLike, userId: string, email: string | null, name: string | null = null): Promise<PdfData> {
  const profilesRaw = await rows(
    db.from('profiles').select('id, label, data, is_self, created_at').eq('owner_id', userId).order('created_at', { ascending: true }),
  );
  const scansRaw = await rows(
    db
      .from('scans')
      .select('created_at, barcode, source, product, verdict, profile_id')
      .eq('owner_id', userId)
      .order('created_at', { ascending: false })
      .limit(5000),
  );
  const reactionsRaw = await rows(
    db
      .from('reactions')
      .select('occurred_on, profile_id, food_name, kinds, hours_after, ingredients, note, created_at')
      .eq('owner_id', userId)
      .order('created_at', { ascending: false })
      .limit(5000),
  );
  const ledgerRaw = await rows(
    db.from('credit_ledger').select('created_at, delta, reason').eq('owner_id', userId).order('created_at', { ascending: false }).limit(10000),
  );
  const menusRaw = await rows(
    db.from('event_menus').select('id, slug, title, event_date, valid_to, kind, created_at').eq('owner_id', userId).order('created_at', { ascending: false }).limit(500),
  );
  const menuIds = menusRaw.map((m) => m.id as string).filter(Boolean);
  const dishRows =
    menuIds.length > 0
      ? await rows(db.from('menu_dishes').select('menu_id').in('menu_id', menuIds).limit(60 * menuIds.length))
      : [];
  const dishCount = new Map<string, number>();
  for (const d of dishRows) {
    const id = String(d.menu_id);
    dishCount.set(id, (dishCount.get(id) ?? 0) + 1);
  }

  return {
    name,
    email,
    exportedAt: new Date(),
    profiles: profilesRaw.map((p) => ({ id: String(p.id), label: String(p.label), data: (p.data ?? {}) as ProfileData, is_self: p.is_self === true })),
    scans: scansRaw.map((s) => ({
      created_at: String(s.created_at),
      barcode: (s.barcode as string | null) ?? null,
      source: String(s.source ?? 'open_food_facts'),
      product: (s.product as { name?: string } | null) ?? null,
      verdict: (s.verdict as { status?: string; reason?: string } | null) ?? null,
      profile_id: String(s.profile_id),
    })),
    reactions: reactionsRaw.map((r) => ({
      occurred_on: String(r.occurred_on),
      profile_id: String(r.profile_id),
      food_name: String(r.food_name ?? ''),
      kinds: (r.kinds as string[]) ?? [],
      hours_after: typeof r.hours_after === 'number' ? r.hours_after : r.hours_after != null ? Number(r.hours_after) : null,
      ingredients: (r.ingredients as string[]) ?? [],
      note: (r.note as string | null) ?? null,
    })),
    ledger: ledgerRaw.map((l) => ({ created_at: String(l.created_at), delta: Number(l.delta ?? 0), reason: String(l.reason ?? '') })),
    menus: menusRaw.map((m) => ({
      title: String(m.title ?? ''),
      slug: String(m.slug ?? ''),
      date: (m.event_date as string | null) ?? (m.valid_to as string | null) ?? null,
      dishes: dishCount.get(String(m.id)) ?? 0,
    })),
  };
}

type Cell = string | { pills: { label: string; status: VerdictStatus }[] };
interface Column {
  label: string;
  width: number;
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${fmtDate(iso)} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** Renders the report into a PDF Buffer. `compress: false` keeps the text searchable. */
export async function renderPdf(data: PdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: PAGE_MARGIN, bottom: PAGE_MARGIN + 16, left: PAGE_MARGIN, right: PAGE_MARGIN },
      bufferPages: true,
      compress: false,
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      drawReport(doc, data);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function drawReport(doc: PDFKit.PDFDocument, data: PdfData): void {
  const regular = HAS_FONTS ? 'Inter' : 'Helvetica';
  const semibold = HAS_FONTS ? 'InterSemi' : 'Helvetica-Bold';
  if (HAS_FONTS) {
    doc.registerFont('Inter', FONT_REGULAR);
    doc.registerFont('InterSemi', FONT_SEMIBOLD);
  }
  doc.font(regular);
  const width = doc.page.width - PAGE_MARGIN * 2;
  const bottomLimit = () => doc.page.height - PAGE_MARGIN - 16;

  const ensureSpace = (needed: number) => {
    if (doc.y + needed > bottomLimit()) {
      doc.addPage();
      return true;
    }
    return false;
  };

  // --- Page 1 header ---------------------------------------------------------
  if (fs.existsSync(LOCKUP_PATH)) {
    try {
      doc.image(LOCKUP_PATH, PAGE_MARGIN, PAGE_MARGIN, { width: 113 });
    } catch {
      // logo optional
    }
  }
  doc.y = PAGE_MARGIN + 70;
  doc.font(semibold).fontSize(22).fillColor(COLOR.ink).text('Your Healthiyo data', PAGE_MARGIN, doc.y);
  doc.font(regular).fontSize(10).fillColor(COLOR.muted);
  doc.text(
    `Account: ${data.name ? `${data.name} · ` : ''}${data.email ?? 'Guest'}  ·  Exported ${fmtDateTime(data.exportedAt.toISOString())} (Dubai time, GST)`,
    PAGE_MARGIN,
    doc.y + 4,
  );
  doc.moveDown(1.2);

  const heading = (text: string) => {
    ensureSpace(46);
    doc.moveDown(0.6);
    doc.font(semibold).fontSize(14).fillColor(COLOR.ink).text(text, PAGE_MARGIN, doc.y);
    doc.moveDown(0.3);
  };

  /** Table with repeating header row and page breaks. */
  const table = (columns: Column[], body: Cell[][]) => {
    const pad = 5;
    const drawHeader = () => {
      const y = doc.y;
      doc.rect(PAGE_MARGIN, y, width, 20).fill(COLOR.soft);
      doc.font(semibold).fontSize(8.5).fillColor(COLOR.muted);
      let x = PAGE_MARGIN + pad;
      for (const c of columns) {
        doc.text(c.label, x, y + 6, { width: c.width - pad * 2, lineBreak: false, ellipsis: true });
        x += c.width;
      }
      doc.y = y + 20;
    };
    const cellText = (cell: Cell) => (typeof cell === 'string' ? cell : cell.pills.map((p) => `${p.label}: ${STATUS_WORDS[p.status]}`).join(' · '));
    const rowHeight = (row: Cell[]) => {
      doc.font(regular).fontSize(8.5);
      let h = 0;
      columns.forEach((c, i) => {
        const text = cellText(row[i] ?? '') || ' ';
        const th = doc.heightOfString(text, { width: c.width - pad * 2 });
        if (th > h) h = th;
      });
      return Math.max(18, h + pad * 2);
    };
    const drawRow = (row: Cell[]) => {
      const h = rowHeight(row);
      if (ensureSpace(h)) drawHeader();
      const y = doc.y;
      doc.font(regular).fontSize(8.5).fillColor(COLOR.ink);
      let x = PAGE_MARGIN + pad;
      columns.forEach((c, i) => {
        const cell = row[i] ?? '';
        if (typeof cell === 'string') {
          doc.text(cell || '—', x, y + pad, { width: c.width - pad * 2 });
        } else {
          // Verdict pills: one rounded pill per person, stacked if they don't fit on the line.
          let px = x;
          let py = y + pad;
          doc.font(semibold).fontSize(7.5);
          for (const p of cell.pills) {
            const text = `${p.label}: ${STATUS_WORDS[p.status]}`;
            const tw = doc.widthOfString(text) + 10;
            if (px + tw > x + c.width - pad * 2 && px > x) {
              px = x;
              py += 13;
            }
            doc.roundedRect(px, py, tw, 11, 5.5).fill(VERDICT_COLOR[p.status] ?? '#6B7280');
            doc.fillColor('#FFFFFF').text(text, px + 5, py + 2, { lineBreak: false });
            doc.font(semibold).fontSize(7.5);
            px += tw + 4;
          }
          doc.fillColor(COLOR.ink);
        }
        x += c.width;
      });
      doc.y = y + h;
      doc.moveTo(PAGE_MARGIN, doc.y).lineTo(PAGE_MARGIN + width, doc.y).lineWidth(0.5).strokeColor(COLOR.line).stroke();
    };

    drawHeader();
    for (const row of body) drawRow(row);
    if (body.length === 0) {
      doc.font(regular).fontSize(9).fillColor(COLOR.muted).text('None', PAGE_MARGIN + pad, doc.y + 6);
      doc.moveDown(0.6);
    }
  };

  const labelFor = (id: string) => data.profiles.find((p) => p.id === id)?.label ?? 'Unknown';

  // --- Family profiles -------------------------------------------------------
  heading('Family profiles');
  table(
    [
      { label: 'Nickname', width: width * 0.15 },
      { label: 'Age group', width: width * 0.11 },
      { label: 'Sex', width: width * 0.11 },
      { label: 'Conditions', width: width * 0.14 },
      { label: 'Allergies', width: width * 0.14 },
      { label: 'Diet', width: width * 0.11 },
      { label: 'Trigger foods', width: width * 0.24 },
    ],
    data.profiles.map((p) => {
      const d = p.data;
      const allergies = (d.allergies ?? []).map((a) => `${ALLERGY_LABELS[a] ?? a}${(d.severeAllergies ?? []).includes(a) ? ' (severe)' : ''}`).join(', ');
      const triggers = (d.triggerFoods ?? []).map((t) => `${t.food} (${t.status})`).join(', ');
      return [
        p.is_self ? `${p.label} (you)` : p.label,
        AGE_BAND_LABELS[d.ageBand] ?? String(d.ageBand ?? ''),
        SEX_LABELS[d.sex ?? 'not_said'] ?? 'Prefer not to say',
        (d.conditions ?? []).map((c) => CONDITION_LABELS[c] ?? c).join(', ') + (d.pregnant ? ', Pregnant' : ''),
        allergies,
        (d.diets ?? []).map((x) => DIET_LABELS[x] ?? x).join(', '),
        triggers,
      ];
    }),
  );

  // --- Scan history ----------------------------------------------------------
  heading('Scan history');
  // One row per household scan (rows inserted together share created_at).
  const groups = new Map<string, PdfData['scans']>();
  for (const s of data.scans) {
    const key = `${s.created_at}|${s.product?.name ?? ''}|${s.barcode ?? ''}`;
    const list = groups.get(key);
    if (list) list.push(s);
    else groups.set(key, [s]);
  }
  const scanRows: Cell[][] = [...groups.values()].map((g) => {
    const first = g[0];
    const statuses = g.map((s) => (s.verdict?.status ?? 'no_data') as VerdictStatus);
    const strictest = statuses.reduce((w, s) => (STRICTNESS[s] < STRICTNESS[w] ? s : w), statuses[0]);
    const strictestRow = g.find((s) => (s.verdict?.status ?? 'no_data') === strictest) ?? first;
    const name = first.product?.name ? first.product.name : first.source === 'label_photo' ? `Label photo${first.barcode ? ` · ${first.barcode}` : ''}` : first.barcode ?? 'Scanned product';
    return [
      fmtDateTime(first.created_at),
      name,
      first.source === 'label_photo' ? 'From label photo' : 'From barcode',
      { pills: g.map((s) => ({ label: labelFor(s.profile_id), status: (s.verdict?.status ?? 'no_data') as VerdictStatus })) },
      strictestRow.verdict?.reason ?? '',
    ];
  });
  table(
    [
      { label: 'Date', width: width * 0.17 },
      { label: 'Product', width: width * 0.25 },
      { label: 'Source', width: width * 0.13 },
      { label: 'Verdicts', width: width * 0.23 },
      { label: 'Reason', width: width * 0.22 },
    ],
    scanRows,
  );

  // --- Reactions -------------------------------------------------------------
  heading('Reactions');
  table(
    [
      { label: 'Date', width: width * 0.15 },
      { label: 'Person', width: width * 0.13 },
      { label: 'Food', width: width * 0.24 },
      { label: 'Reaction', width: width * 0.26 },
      { label: 'After', width: width * 0.1 },
      { label: 'Ingredients', width: width * 0.12 },
    ],
    data.reactions.map((r) => [
      fmtDate(r.occurred_on),
      labelFor(r.profile_id),
      r.food_name + (r.note ? ` — “${r.note}”` : ''),
      r.kinds.map((k) => REACTION_KIND_LABELS[k as ReactionKind] ?? k).join(', '),
      r.hours_after !== null ? `${r.hours_after}h` : '',
      r.ingredients.join(', '),
    ]),
  );

  // --- Credits ---------------------------------------------------------------
  heading('Credits');
  const balance = data.ledger.reduce((sum, l) => sum + l.delta, 0);
  doc.font(semibold).fontSize(11).fillColor(COLOR.ink).text(`Balance: ${balance} credits`, PAGE_MARGIN, doc.y);
  doc.moveDown(0.3);
  table(
    [
      { label: 'Date', width: width * 0.34 },
      { label: 'Reason', width: width * 0.4 },
      { label: 'Change', width: width * 0.26 },
    ],
    data.ledger.map((l) => [fmtDateTime(l.created_at), creditReasonWords(l.reason), `${l.delta > 0 ? '+' : ''}${l.delta}`]),
  );

  // --- Event menus -----------------------------------------------------------
  heading('Event menus');
  table(
    [
      { label: 'Title', width: width * 0.42 },
      { label: 'Date', width: width * 0.18 },
      { label: 'Dishes', width: width * 0.12 },
      { label: 'Link', width: width * 0.28 },
    ],
    data.menus.map((m) => [m.title, m.date ? fmtDate(m.date) : '—', String(m.dishes), `https://www.healthiyo.com/m/${m.slug}`]),
  );

  // --- Footers on every page ---------------------------------------------------
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const y = doc.page.height - 38;
    doc.font(regular).fontSize(8).fillColor(COLOR.muted);
    doc.text('Not medical advice', PAGE_MARGIN, y, { lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, PAGE_MARGIN, y, { width, align: 'right', lineBreak: false });
  }
}

/** Core of the PDF route, split out so tests can pass a fake db and mock res. */
export async function handlePdfExport(deps: { db?: unknown; userId?: string; email?: string | null; name?: string | null }, res: Response): Promise<void> {
  if (!deps.userId) {
    res.status(401).json({ error: 'Missing access token' });
    return;
  }
  if (!deps.db) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  try {
    const data = await loadPdfData(deps.db as DbLike, deps.userId, deps.email ?? null, deps.name ?? null);
    const pdf = await renderPdf(data);
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="healthiyo-data-${date}.pdf"`);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  } catch (err) {
    console.error('PDF export failed', err);
    res.status(500).json({ error: "Couldn't build your PDF. Try again or download the JSON file." });
  }
}

// --- One-time download links (for Android's download manager in the PWA) ------

export const EXPORT_TOKEN_TTL_MS = 60_000;
const exportTokens = new Map<string, { userId: string; email: string | null; name: string | null; expiresAt: number }>();

/** Creates a random 32-byte token tied to one user, valid for 60 seconds. */
export function createExportToken(userId: string, email: string | null, now = Date.now(), name: string | null = null): string {
  for (const [k, v] of exportTokens) {
    if (v.expiresAt <= now) exportTokens.delete(k);
  }
  const token = randomBytes(32).toString('hex');
  exportTokens.set(token, { userId, email, name, expiresAt: now + EXPORT_TOKEN_TTL_MS });
  return token;
}

/** Resolves a token once; expired or unknown tokens return null. */
export function resolveExportToken(token: string, now = Date.now()): { userId: string; email: string | null; name: string | null } | null {
  const entry = exportTokens.get(token);
  if (!entry) return null;
  exportTokens.delete(token); // one-time
  if (entry.expiresAt <= now) return null;
  return { userId: entry.userId, email: entry.email, name: entry.name };
}

async function userInfo(userId: string): Promise<{ email: string | null; name: string | null }> {
  if (!admin) return { email: null, name: null };
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    const meta = (data.user?.user_metadata ?? {}) as { display_name?: string; full_name?: string };
    return { email: data.user?.email ?? null, name: (meta.display_name || meta.full_name || '').trim() || null };
  } catch {
    return { email: null, name: null };
  }
}

/** POST /api/account/export-link (requireUser, 5 a day): { url } good for 60 s. */
export const exportLink: RequestHandler = async (_req, res) => {
  const userId: string | undefined = res.locals.userId;
  if (!userId) {
    res.status(401).json({ error: 'Missing access token' });
    return;
  }
  const { email, name } = await userInfo(userId);
  const token = createExportToken(userId, email, Date.now(), name);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ url: `/api/account/export.pdf?t=${token}` });
};

/**
 * GET /api/account/export.pdf
 * - ?t=<one-time token>: no Authorization header (browser download), valid 60 s.
 * - otherwise: Authorization header (desktop), requireUser + 5 a day.
 */
export const exportPdf: RequestHandler = async (req, res) => {
  const t = typeof req.query.t === 'string' ? req.query.t : '';
  if (t) {
    const resolved = resolveExportToken(t);
    if (!resolved) {
      res.status(404).json({ error: 'This download link has expired. Go back to the app and try again.' });
      return;
    }
    await handlePdfExport({ db: admin, userId: resolved.userId, email: resolved.email, name: resolved.name }, res);
    return;
  }
  const userId: string | undefined = res.locals.userId;
  const info = userId ? await userInfo(userId) : { email: null, name: null };
  await handlePdfExport({ db: admin, userId, email: info.email, name: info.name }, res);
};

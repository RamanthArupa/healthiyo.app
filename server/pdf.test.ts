import test from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import { handlePdfExport, loadPdfData } from './pdf';
import type { DbLike } from './account';

type Row = Record<string, unknown>;

/** Fake admin client: eq/in/order/limit filters over static tables that hold two users' rows. */
function fakeDb(tables: Record<string, Row[]>) {
  function builder(rows: Row[]) {
    const eqs: [string, unknown][] = [];
    const ins: [string, unknown[]][] = [];
    let limitN = Infinity;
    const b: Record<string, unknown> = {
      eq(c: string, v: unknown) {
        eqs.push([c, v]);
        return b;
      },
      in(c: string, vs: unknown[]) {
        ins.push([c, vs]);
        return b;
      },
      order() {
        return b;
      },
      limit(n: number) {
        limitN = n;
        return b;
      },
      then(resolve: (v: unknown) => unknown) {
        const out = rows
          .filter((r) => eqs.every(([c, v]) => r[c] === v) && ins.every(([c, vs]) => vs.includes(r[c] as never)))
          .slice(0, limitN);
        return Promise.resolve({ data: out, error: null }).then(resolve);
      },
    };
    return b;
  }
  return {
    from(table: string) {
      return { select: () => builder(tables[table] ?? []) };
    },
  };
}

const PROFILE_A = { id: 'p-a', owner_id: 'user-a', label: 'Me', data: { ageBand: 'adult', conditions: [], allergies: ['milk'], severeAllergies: [], diets: [], triggerFoods: [], goal: 'none', pregnant: false, notes: '' }, created_at: '2026-12-19T01:00:00Z' };
const TABLES: Record<string, Row[]> = {
  profiles: [PROFILE_A, { ...PROFILE_A, id: 'p-b', owner_id: 'user-b', label: 'Other Person' }],
  scans: [
    { owner_id: 'user-a', profile_id: 'p-a', barcode: '5410041143508', source: 'open_food_facts', product: { name: 'Tuc' }, verdict: { status: 'red', reason: 'Contains milk' }, created_at: '2026-12-19T02:00:00Z' },
    { owner_id: 'user-b', profile_id: 'p-b', barcode: '0000000000000', source: 'open_food_facts', product: { name: 'Other snack' }, verdict: { status: 'green', reason: 'ok' }, created_at: '2026-12-19T02:00:00Z' },
  ],
  reactions: [
    { owner_id: 'user-a', profile_id: 'p-a', food_name: 'Porridge', kinds: ['rash_itch'], hours_after: 2, ingredients: ['oats'], note: null, occurred_on: '2026-12-18', created_at: '2026-12-19T03:00:00Z' },
    { owner_id: 'user-b', profile_id: 'p-b', food_name: 'Other dish', kinds: ['other'], hours_after: null, ingredients: [], note: null, occurred_on: '2026-12-18', created_at: '2026-12-19T03:00:00Z' },
  ],
  credit_ledger: [
    { owner_id: 'user-a', delta: 20, reason: 'signup', created_at: '2026-12-19T00:00:00Z' },
    { owner_id: 'user-b', delta: 20, reason: 'signup', created_at: '2026-12-19T00:00:00Z' },
  ],
  event_menus: [
    { owner_id: 'user-a', id: 'menu-a', slug: 'abcdefghij', title: 'A menu', event_date: '2026-12-20', valid_to: null, kind: 'event', created_at: '2026-12-19T05:00:00Z' },
    { owner_id: 'user-b', id: 'menu-b', slug: 'klmnopqrst', title: 'B menu', event_date: '2026-12-20', valid_to: null, kind: 'event', created_at: '2026-12-19T05:00:00Z' },
  ],
  menu_dishes: [
    { menu_id: 'menu-a' },
    { menu_id: 'menu-a' },
    { menu_id: 'menu-b' },
  ],
};

function mockRes() {
  const res: Record<string, unknown> = { headers: {} as Record<string, string>, statusCode: 0, body: null as unknown, headersSent: false };
  res.setHeader = (name: string, value: string) => {
    (res.headers as Record<string, string>)[name] = value;
  };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body: unknown) => {
    res.body = body;
    return res;
  };
  res.send = (body: unknown) => {
    res.body = body;
    res.headersSent = true;
    return res;
  };
  return res;
}

test('the PDF route refuses without auth', async () => {
  const res = mockRes();
  await handlePdfExport({ db: fakeDb(TABLES), userId: undefined }, res as unknown as Response);
  assert.equal(res.statusCode, 401);
  assert.equal(res.headersSent, false);
});

test('the PDF route returns application/pdf with only this user’s rows', async () => {
  const db = fakeDb(TABLES);
  const data = await loadPdfData(db as unknown as DbLike, 'user-a', 'a@example.com');
  assert.deepEqual(data.profiles.map((p) => p.label), ['Me']);
  assert.deepEqual(data.scans.map((s) => s.product?.name), ['Tuc']);
  assert.deepEqual(data.reactions.map((r) => r.food_name), ['Porridge']);
  assert.deepEqual(data.ledger.map((l) => l.delta), [20]);
  assert.deepEqual(data.menus.map((m) => [m.title, m.dishes]), [['A menu', 2]]);
  assert.ok(!JSON.stringify(data).includes('user-b'));
  assert.ok(!JSON.stringify(data).includes('Other'));

  const res = mockRes();
  await handlePdfExport({ db, userId: 'user-a', email: 'a@example.com' }, res as unknown as Response);
  assert.equal((res.headers as Record<string, string>)['Content-Type'], 'application/pdf');
  assert.match((res.headers as Record<string, string>)['Content-Disposition'], /attachment; filename="healthiyo-data-\d{4}-\d{2}-\d{2}\.pdf"/);
  const pdf = res.body as Buffer;
  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
});

test('one-time token works once, expires after 60 s, and belongs to one user only', async () => {
  const { createExportToken, resolveExportToken, EXPORT_TOKEN_TTL_MS } = await import('./pdf');
  const t0 = 1_000_000;
  const token = createExportToken('user-a', 'a@example.com', t0);
  assert.equal(token.length, 64);
  // first use resolves to that one user
  assert.deepEqual(resolveExportToken(token, t0 + 1000), { userId: 'user-a', email: 'a@example.com', name: null });
  // second use fails
  assert.equal(resolveExportToken(token, t0 + 1000), null);

  // expired after 60 s
  const expired = createExportToken('user-a', 'a@example.com', t0);
  assert.equal(resolveExportToken(expired, t0 + EXPORT_TOKEN_TTL_MS + 1), null);

  // a token for user-b never loads user-a's rows
  const tokenB = createExportToken('user-b', 'b@example.com', t0);
  const resolvedB = resolveExportToken(tokenB, t0 + 500);
  assert.equal(resolvedB?.userId, 'user-b');
  const dataB = await loadPdfData(fakeDb(TABLES) as unknown as DbLike, resolvedB!.userId, resolvedB!.email);
  assert.deepEqual(dataB.profiles.map((p) => p.label), ['Other Person']);
  assert.ok(!JSON.stringify(dataB).includes('Tuc'));
});

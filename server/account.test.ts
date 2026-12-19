import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExport, deleteAccount, deleteAccountData, exportAccount, type AuthAdminLike, type DbLike } from './account';

type Row = Record<string, unknown>;

/** In-memory fake of the admin client surface used by server/account.ts. */
function fakeDb(tables: Record<string, Row[]>) {
  function builder(rows: Row[]) {
    const eqs: [string, unknown][] = [];
    const ins: [string, unknown[]][] = [];
    const orders: [string, boolean][] = [];
    let limitN = Infinity;
    const b: Record<string, unknown> = {
      eq(column: string, value: unknown) {
        eqs.push([column, value]);
        return b;
      },
      in(column: string, values: unknown[]) {
        ins.push([column, values]);
        return b;
      },
      order(column: string, opts: { ascending: boolean }) {
        orders.push([column, opts.ascending]);
        return b;
      },
      limit(n: number) {
        limitN = n;
        return b;
      },
      then(resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) {
        let out = rows.filter(
          (r) =>
            eqs.every(([c, v]) => r[c] === v) &&
            ins.every(([c, vs]) => vs.includes(r[c] as never)),
        );
        for (const [c, asc] of [...orders].reverse()) {
          out = [...out].sort((a, x) => (String(a[c]) < String(x[c]) ? -1 : 1) * (asc ? 1 : -1));
        }
        return Promise.resolve({ data: out.slice(0, limitN), error: null }).then(resolve, reject);
      },
    };
    return b;
  }
  return {
    from(table: string) {
      return {
        select: () => builder(tables[table] ?? []),
        delete: () => builder(tables[table] ?? []),
      };
    },
  };
}

const TABLES: Record<string, Row[]> = {
  profiles: [
    { owner_id: 'user-a', label: 'Me', data: { ageBand: 'adult' }, created_at: '2026-12-19T01:00:00Z' },
    { owner_id: 'user-b', label: 'Other', data: { ageBand: 'adult' }, created_at: '2026-12-19T01:00:00Z' },
  ],
  scans: [
    { owner_id: 'user-a', profile_id: 'p-a', barcode: '5410041143508', product: { name: 'Tuc' }, verdict: { status: 'red' }, created_at: '2026-12-19T02:00:00Z' },
    { owner_id: 'user-b', profile_id: 'p-b', barcode: '0000000000000', product: { name: 'Other snack' }, verdict: { status: 'green' }, created_at: '2026-12-19T02:00:00Z' },
  ],
  reactions: [
    { owner_id: 'user-a', profile_id: 'p-a', food_name: 'Porridge', source: 'homemade', ingredients: ['oats'], kinds: ['rash_itch'], created_at: '2026-12-19T03:00:00Z' },
    { owner_id: 'user-b', profile_id: 'p-b', food_name: 'Other dish', source: 'homemade', ingredients: [], kinds: ['other'], created_at: '2026-12-19T03:00:00Z' },
  ],
  credit_ledger: [
    { owner_id: 'user-a', delta: 20, reason: 'signup', ref: 'signup', created_at: '2026-12-19T00:00:00Z' },
    { owner_id: 'user-b', delta: 20, reason: 'signup', ref: 'signup', created_at: '2026-12-19T00:00:00Z' },
  ],
  payment_orders: [
    { owner_id: 'user-a', order_id: 'order_a', pack_id: 'pack_60', credits: 60, amount: 499, currency: 'USD', status: 'paid', created_at: '2026-12-19T04:00:00Z' },
    { owner_id: 'user-b', order_id: 'order_b', pack_id: 'pack_60', credits: 60, amount: 499, currency: 'USD', status: 'paid', created_at: '2026-12-19T04:00:00Z' },
  ],
  event_menus: [
    { owner_id: 'user-a', id: 'menu-a', title: 'A menu', event_date: '2026-12-20', venue_note: '', kitchen_note: '', published_at: null, created_at: '2026-12-19T05:00:00Z' },
    { owner_id: 'user-b', id: 'menu-b', title: 'B menu', event_date: '2026-12-20', venue_note: '', kitchen_note: '', published_at: null, created_at: '2026-12-19T05:00:00Z' },
  ],
  menu_dishes: [
    { menu_id: 'menu-a', position: 1, name: 'A dish', ingredients: 'oats', contains: [], may_contain: [] },
    { menu_id: 'menu-b', position: 1, name: 'B dish', ingredients: 'nuts', contains: [], may_contain: [] },
  ],
};

test('export returns only this user’s rows', async () => {
  const data = await buildExport(fakeDb(TABLES) as unknown as DbLike, 'user-a');
  const json = JSON.stringify(data);

  assert.deepEqual(data.profiles.map((p) => p.label), ['Me']);
  assert.deepEqual(data.scans.map((s) => [s.barcode, s.name, s.verdict]), [['5410041143508', 'Tuc', { status: 'red' }]]);
  assert.deepEqual(data.reactions.map((r) => r.food_name), ['Porridge']);
  assert.deepEqual(data.creditLedger.map((c) => c.owner_id), ['user-a']);
  assert.deepEqual(data.paymentOrders.map((o) => o.order_id), ['order_a']);
  assert.deepEqual(data.eventMenus.map((m) => m.title), ['A menu']);
  assert.deepEqual((data.eventMenus[0].dishes as Row[]).map((d) => d.name), ['A dish']);
  assert.ok(!json.includes('user-b'));
  assert.ok(!json.includes('Other'));
  assert.ok(!json.includes('order_b'));
});

test('delete removes storage objects (paged) before the user', async () => {
  const ops: string[] = [];
  const removed: string[][] = [];
  let listCalls = 0;
  const db = {
    storage: {
      from: () => ({
        list: async (path: string, opts?: { limit?: number; offset?: number }) => {
          ops.push(`list:${path}:${opts?.offset ?? 0}`);
          listCalls += 1;
          const data =
            listCalls === 1
              ? Array.from({ length: 100 }, (_, i) => ({ name: `photo-${i}.jpg` }))
              : [{ name: 'last.jpg' }];
          return { data, error: null };
        },
        remove: async (paths: string[]) => {
          ops.push('remove');
          removed.push(paths);
          return { data: null, error: null };
        },
      }),
    },
  } as unknown as DbLike;
  const auth = {
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          ops.push(`deleteUser:${id}`);
          return { error: null };
        },
      },
    },
  } as unknown as AuthAdminLike;

  const summary = await deleteAccountData(db, auth, 'user-a');

  assert.equal(summary.photosRemoved, 101);
  assert.deepEqual(ops, ['list:user-a/:0', 'list:user-a/:100', 'remove', 'deleteUser:user-a']);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].length, 101);
  assert.ok(removed[0].every((p) => p.startsWith('user-a/')));
});

test('a storage failure stops before the user is deleted', async () => {
  const ops: string[] = [];
  const db = {
    storage: {
      from: () => ({
        list: async () => ({ data: [{ name: 'a.jpg' }], error: null }),
        remove: async () => {
          ops.push('remove');
          return { data: null, error: { message: 'storage down' } };
        },
      }),
    },
  } as unknown as DbLike;
  const auth = {
    auth: {
      admin: {
        deleteUser: async () => {
          ops.push('deleteUser');
          return { error: null };
        },
      },
    },
  } as unknown as AuthAdminLike;

  await assert.rejects(() => deleteAccountData(db, auth, 'user-a'), /storage down/);
  assert.deepEqual(ops, ['remove']);
});

test('delete account and export routes refuse without auth', async () => {
  for (const handler of [deleteAccount, exportAccount]) {
    const res: Record<string, unknown> = {
      locals: {},
      statusCode: 0,
      body: null as unknown,
    };
    res.status = (code: number) => {
      res.statusCode = code;
      return res;
    };
    res.json = (body: unknown) => {
      res.body = body;
      return res;
    };
    await (handler as unknown as (req: unknown, res: unknown, next: unknown) => Promise<void>)({}, res, () => {});
    assert.equal(res.statusCode, 401);
  }
});

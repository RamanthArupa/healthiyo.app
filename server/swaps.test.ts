import test from 'node:test';
import assert from 'node:assert/strict';
import { recordSwapTaken, swapsFor } from './swaps';

interface Op {
  table: string;
  op: string;
  args?: unknown[];
}

/** Fake admin client recording every operation, for the scans gate and swap-taken paths. */
function fakeDb(opts: { scanCount?: number; latestScanId?: string } = {}) {
  const ops: Op[] = [];
  const db = {
    from(table: string) {
      return {
        select(_columns: string, _opts?: unknown) {
          ops.push({ table, op: 'select' });
          const chain: Record<string, unknown> = { args: [] as unknown[] };
          chain.eq = (...a: unknown[]) => {
            (chain.args as unknown[]).push(a);
            return chain;
          };
          chain.gte = (...a: unknown[]) => {
            (chain.args as unknown[]).push(a);
            return chain;
          };
          chain.order = (...a: unknown[]) => {
            (chain.args as unknown[]).push(a);
            return chain;
          };
          chain.limit = (...a: unknown[]) => {
            (chain.args as unknown[]).push(a);
            return chain;
          };
          chain.then = (resolve: (v: unknown) => unknown) =>
            Promise.resolve({
              count: opts.scanCount ?? 0,
              data: opts.latestScanId ? [{ id: opts.latestScanId }] : [],
              error: null,
            }).then(resolve);
          return chain;
        },
        update(values: Record<string, unknown>) {
          ops.push({ table, op: 'update', args: [values] });
          const chain: Record<string, unknown> = {};
          chain.eq = (...a: unknown[]) => {
            ops.push({ table, op: 'update.eq', args: a });
            return chain;
          };
          chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve);
          return chain;
        },
        insert(row: unknown) {
          ops.push({ table, op: 'insert', args: [row] });
          return Promise.resolve({ error: null });
        },
        upsert(row: unknown) {
          ops.push({ table, op: 'upsert', args: [row] });
          return Promise.resolve({ error: null });
        },
      };
    },
  };
  return { db, ops };
}

test('a locked product returns 402 and never fetches candidates', async () => {
  const { db } = fakeDb({ scanCount: 0 });
  let fetched = 0;
  const fetchImpl = (async () => {
    fetched += 1;
    throw new Error('fetch should not be called for a locked product');
  }) as unknown as typeof fetch;

  const result = await swapsFor('user-a', '5410041143508', { db, fetchImpl, now: () => Date.parse('2026-12-19T12:00:00Z') });
  assert.equal(result.status, 402);
  assert.deepEqual(result.body, { locked: true });
  assert.equal(fetched, 0);
});

test('recording a swap updates the latest scan and logs swap_taken without creating a scan', async () => {
  const { db, ops } = fakeDb({ latestScanId: 'scan-1' });
  await recordSwapTaken(db, 'user-a', '5410041143508', '3245550078964');

  const scansOps = ops.filter((o) => o.table === 'scans').map((o) => o.op);
  assert.deepEqual(scansOps, ['select', 'update', 'update.eq', 'update.eq']);
  assert.ok(!scansOps.some((op) => op === 'insert' || op === 'upsert'), 'no new scan row');

  const update = ops.find((o) => o.table === 'scans' && o.op === 'update');
  assert.deepEqual(update?.args?.[0], { swapped_to: '3245550078964' });

  const eqs = ops.filter((o) => o.op === 'update.eq').map((o) => o.args);
  assert.deepEqual(eqs, [
    ['id', 'scan-1'],
    ['owner_id', 'user-a'],
  ]);

  const events = ops.filter((o) => o.table === 'events');
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].args?.[0], { owner_id: 'user-a', name: 'swap_taken', source: 'tap' });
});

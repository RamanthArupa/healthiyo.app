import test from 'node:test';
import assert from 'node:assert/strict';
import { claimSelf, type SelfClient } from './profiles';

test('claimSelf clears the old This is me profile first, then sets the new one', async () => {
  const ops: string[] = [];
  const db: SelfClient = {
    from(table) {
      assert.equal(table, 'profiles');
      return {
        update(patch) {
          return {
            eq(col, val) {
              const finish = (extra?: string) => {
                ops.push(`${extra ?? ''}${col}=${String(val)}:${JSON.stringify(patch)}`);
                return Promise.resolve({ error: null });
              };
              const p = finish() as unknown as PromiseLike<{ error: unknown }> & { neq: (c: string, v: unknown) => PromiseLike<{ error: unknown }> };
              p.neq = (c, v) => {
                ops.push(`neq ${c}=${String(v)}`);
                return Promise.resolve({ error: null });
              };
              return p;
            },
          };
        },
      };
    },
  };
  await claimSelf('p-new', db);
  // 1) clear is_self on everyone else, 2) set is_self on the new profile.
  assert.deepEqual(ops, ['is_self=true:{"is_self":false}', 'neq id=p-new', 'id=p-new:{"is_self":true}']);
});

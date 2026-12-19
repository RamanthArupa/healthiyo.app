import test from 'node:test';
import assert from 'node:assert/strict';
import { importMenuDraft } from './menuProviders';

const DOC = {
  format: 'healthiyo-menu/v1',
  title: 'Imported menu',
  provider: { name: 'Test Kitchen', kind: 'restaurant', city: 'Dubai' },
  location: { name: 'Branch 1', nuts_in_kitchen: true, kitchen_note: 'Nuts used here' },
  sections: [
    {
      title: 'Starters',
      dishes: [
        { name: 'Hummus', contains: ['sesame'], may_contain: [], ingredients_text: 'Chickpeas, tahini', diet_tags: ['vegan'], serving_g: 120, kcal_per_serving: 180 },
        { name: 'Falafel', contains: [], may_contain: ['gluten'], ingredients_text: 'Chickpeas' },
      ],
    },
  ],
};

interface Op {
  table: string;
  op: string;
  row?: unknown;
}

function fakeDb() {
  const ops: Op[] = [];
  const db = {
    from(table: string) {
      return {
        select(_cols: string) {
          ops.push({ table, op: 'select' });
          return { eq: () => ({ eq: async () => ({ data: [] }) }) };
        },
        insert(row: unknown) {
          ops.push({ table, op: 'insert', row });
          const result = table === 'provider_locations' ? { id: 'loc-1' } : table === 'event_menus' ? { id: 'menu-1', slug: 'abcdefghij' } : null;
          return {
            select: () => ({ single: async () => ({ data: result, error: null }) }),
            then: (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
          };
        },
      };
    },
  };
  return { db, ops };
}

test('import creates a DRAFT and never publishes', async () => {
  const { db, ops } = fakeDb();
  const result = await importMenuDraft(db, 'prov-1', DOC);
  assert.equal(result.status, 201);
  assert.deepEqual(result.body, { menuId: 'menu-1', slug: 'abcdefghij', status: 'draft' });

  const menuInsert = ops.find((o) => o.table === 'event_menus' && o.op === 'insert');
  assert.ok(menuInsert);
  const row = menuInsert.row as Record<string, unknown>;
  assert.equal(row.status, 'draft');
  assert.equal(row.provider_id, 'prov-1');
  assert.equal(row.published_at, undefined);
  assert.equal(row.owner_id, null);

  const dishInsert = ops.find((o) => o.table === 'menu_dishes' && o.op === 'insert');
  assert.ok(dishInsert);
  assert.ok(Array.isArray(dishInsert.row));
  assert.equal((dishInsert.row as unknown[]).length, 2);

  // Nothing touched menu_versions, and no row was ever written as published.
  assert.ok(!ops.some((o) => o.table === 'menu_versions'));
  assert.ok(!ops.some((o) => o.op === 'update'));
  assert.ok(!JSON.stringify(ops).includes('"status":"published"'));
});

test('import rejects unknown allergen keys before writing anything', async () => {
  const { db, ops } = fakeDb();
  const bad = {
    ...DOC,
    sections: [{ title: 'Starters', dishes: [{ name: 'Mystery', contains: ['unobtainium'], may_contain: [] }] }],
  };
  const result = await importMenuDraft(db, 'prov-1', bad);
  assert.equal(result.status, 400);
  assert.equal(ops.length, 0);
});

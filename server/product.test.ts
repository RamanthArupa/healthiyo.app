import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupProduct, searchProducts } from './product';

type Row = Record<string, unknown>;

/** In-memory fake of the cache tables: table -> key -> row. Records upserts. */
function fakeCacheDb(rows: Record<string, Record<string, Row>>) {
  const upserts: { table: string; row: Row }[] = [];
  return {
    upserts,
    from(table: string) {
      return {
        select: () => ({
          eq: (_column: string, key: unknown) => ({
            maybeSingle: async () => ({ data: rows[table]?.[String(key)] ?? null, error: null }),
          }),
        }),
        upsert: async (row: Row) => {
          upserts.push({ table, row });
          return { error: null };
        },
      };
    },
  };
}

const NOW = Date.parse('2026-12-19T12:00:00Z');
const now = () => NOW;

const CACHED_PRODUCT = {
  barcode: '5410041143508',
  source: 'open_food_facts',
  name: 'Cached Crisps',
  brand: 'Tuc',
  kind: 'food',
  ingredients: 'potato, salt',
  categories: ['en:snacks', 'en:chips'],
  countries: ['en:united-kingdom'],
  food: { name: 'Cached Crisps', isDrink: false, nutrients: { salt: 2.2 }, ingredients: 'potato, salt', allergenPanel: null, mayContain: null, allergenPanelVerified: false },
};

test('product cache hit avoids the fetch', async () => {
  const db = fakeCacheDb({
    product_cache: {
      '5410041143508': { json: CACHED_PRODUCT, fetched_at: '2026-12-19T11:00:00Z' },
    },
  });
  let fetched = 0;
  const fetchImpl = (async () => {
    fetched += 1;
    throw new Error('fetch should not be called');
  }) as unknown as typeof fetch;

  const product = await lookupProduct('5410041143508', { db, fetchImpl, now });
  assert.equal(product?.name, 'Cached Crisps');
  assert.equal(fetched, 0);
  assert.equal(db.upserts.length, 0);
});

test('stale product cache entry is refetched and rewritten', async () => {
  const db = fakeCacheDb({
    product_cache: {
      '5410041143508': { json: CACHED_PRODUCT, fetched_at: '2026-12-01T00:00:00Z' },
    },
  });
  let fetched = 0;
  const fetchImpl = (async (url: string) => {
    fetched += 1;
    if (url.includes('openbeautyfacts')) return { ok: false } as Response;
    return {
      ok: true,
      json: async () => ({
        status: 1,
        product: {
          code: '5410041143508',
          product_name: 'Fresh Crisps',
          nutriments: { salt_100g: 1.2 },
          ingredients_text: 'potato, salt',
          allergens: 'none',
          categories_tags: ['en:chips'],
          countries_tags: ['en:united-kingdom'],
        },
      }),
    } as unknown as Response;
  }) as unknown as typeof fetch;

  const product = await lookupProduct('5410041143508', { db, fetchImpl, now });
  assert.equal(product?.name, 'Fresh Crisps');
  assert.equal(fetched, 2);
  assert.equal(db.upserts.length, 1);
  assert.equal(db.upserts[0].table, 'product_cache');
  assert.equal(db.upserts[0].row.barcode, '5410041143508');
});

test('search cache hit avoids the fetch', async () => {
  const db = fakeCacheDb({
    off_search_cache: {
      'en:chips|world|food': { json: [CACHED_PRODUCT], fetched_at: '2026-12-19T08:00:00Z' },
    },
  });
  let fetched = 0;
  const fetchImpl = (async () => {
    fetched += 1;
    throw new Error('fetch should not be called');
  }) as unknown as typeof fetch;

  const result = await searchProducts('en:chips', null, 'food', { db, fetchImpl, now });
  assert.equal(result.ok, true);
  assert.equal(result.products.length, 1);
  assert.equal(fetched, 0);
});

test('a 429 from the search returns ok false (so swaps can say retry later)', async () => {
  const db = fakeCacheDb({});
  const fetchImpl = (async () => ({ ok: false, status: 429 }) as unknown as Response) as unknown as typeof fetch;
  const result = await searchProducts('en:chips', 'en:united-kingdom', 'food', { db, fetchImpl, now });
  assert.deepEqual(result, { ok: false, products: [] });
  assert.equal(db.upserts.length, 0);
});

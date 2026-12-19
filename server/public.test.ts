import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPublicProduct, publicProduct } from './public';
import type { ProductResult } from '../shared/product';

const PRODUCT: ProductResult = {
  barcode: '5012345678900',
  source: 'open_food_facts',
  name: 'Sea Salt Crisps',
  brand: 'Brand X',
  kind: 'food',
  imageUrl: 'https://images.example/x.jpg',
  ingredients: 'potato, sunflower oil, sea salt',
  categories: ['en:snacks', 'en:chips'],
  countries: ['en:united-kingdom'],
  size: '150 g',
  food: {
    name: 'Sea Salt Crisps',
    isDrink: false,
    nutrients: { fat: 31, saturates: 2.4, sugars: 0.6, salt: 1.6, protein: 6, sodium: 640 },
    ingredients: 'potato, sunflower oil, sea salt',
    allergenPanel: 'Contains: milk (whey)',
    mayContain: null,
    allergenPanelVerified: true,
  },
};

test('public product returns only the allowlisted fields', () => {
  const pub = buildPublicProduct(PRODUCT);
  assert.deepEqual(Object.keys(pub).sort(), ['barcode', 'brand', 'contains', 'isDrink', 'kind', 'lights', 'mayContain', 'name', 'size'].sort());
  assert.equal(pub.name, 'Sea Salt Crisps');
  assert.equal(pub.size, '150 g');
  assert.equal(pub.contains, 'Contains: milk (whey)');
  assert.deepEqual(
    pub.lights.map((l) => [l.nutrient, l.band]),
    [
      ['fat', 'red'],
      ['saturates', 'amber'],
      ['sugars', 'green'],
      ['salt', 'red'],
    ],
  );
  const json = JSON.stringify(pub);
  for (const forbidden of ['ingredients', 'categories', 'countries', 'source', 'imageUrl', 'owner', 'profile', 'verdict', 'sodium', 'protein']) {
    assert.ok(!json.includes(`"${forbidden}"`), `must not expose ${forbidden}`);
  }
});

test('the route rejects a malformed barcode without touching the database', async () => {
  const res: Record<string, unknown> = { locals: {}, statusCode: 0, body: null };
  res.status = (c: number) => {
    res.statusCode = c;
    return res;
  };
  res.json = (b: unknown) => {
    res.body = b;
    return res;
  };
  await (publicProduct as unknown as (req: unknown, res: unknown, next: unknown) => Promise<void>)(
    { params: { barcode: 'abc' } },
    res,
    () => {},
  );
  assert.equal(res.statusCode, 400);
});

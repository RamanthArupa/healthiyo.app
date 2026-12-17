// 40-product benchmark: fetches 40 popular Open Food Facts products and runs the
// food verdict engine for the three synthetic demo profiles.
// Run: npm run benchmark

import { evaluateFood } from '../shared/foodVerdict';
import { DEMO_PROFILES } from '../shared/profile';
import { mapFood } from '../server/product';

const FIELDS = [
  'code',
  'product_name',
  'brands',
  'nutriments',
  'ingredients_text',
  'allergens',
  'allergens_tags',
  'traces',
  'traces_tags',
  'serving_quantity',
  'quantity',
  'categories_tags',
].join(',');

const URL = `https://world.openfoodfacts.org/api/v2/search?fields=${FIELDS}&page_size=40&sort_by=popularity_key`;
const UA = process.env.OFF_USER_AGENT || 'Healthiyo/0.1 (https://github.com/RamanthArupa/healthiyo.app)';

async function main() {
  const res = await fetch(URL, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Open Food Facts returned ${res.status}`);
  const json = (await res.json()) as { products?: Record<string, unknown>[] };
  const products = json.products ?? [];

  const counts: Record<string, number> = {};
  let evaluated = 0;
  let errors = 0;
  let nondeterministic = 0;
  const started = Date.now();

  for (const raw of products.slice(0, 40)) {
    try {
      const code = String(raw.code ?? '');
      const product = mapFood(code, raw);
      if (!product.food) continue;
      for (const demo of DEMO_PROFILES) {
        const a = evaluateFood(product.food, demo.data);
        const b = evaluateFood(product.food, demo.data);
        if (JSON.stringify(a) !== JSON.stringify(b)) nondeterministic++;
        counts[a.status] = (counts[a.status] ?? 0) + 1;
        evaluated++;
      }
    } catch (err) {
      errors++;
      console.error('Product failed', raw.code, err);
    }
  }

  console.log(`Products fetched: ${products.length}`);
  console.log(`Verdicts computed: ${evaluated} (${products.length} products × ${DEMO_PROFILES.length} profiles)`);
  console.log(`Errors: ${errors}`);
  console.log(`Non-deterministic: ${nondeterministic}`);
  console.log(`Status counts: ${JSON.stringify(counts)}`);
  console.log(`Elapsed: ${Date.now() - started} ms`);
  if (errors > 0 || nondeterministic > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

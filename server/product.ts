import type { RequestHandler } from 'express';
import type { FoodProduct } from '../shared/foodVerdict';
import type { ProductResult } from '../shared/product';

const USER_AGENT =
  process.env.OFF_USER_AGENT || 'Healthiyo/0.1 (https://github.com/RamanthArupa/healthiyo.app)';

const OFF_FIELDS = [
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
  'serving_size',
  'quantity',
  'categories_tags',
  'image_front_small_url',
].join(',');

const OBF_FIELDS = ['code', 'product_name', 'brands', 'ingredients_text', 'image_front_small_url', 'categories_tags'].join(',');

type OffProduct = Record<string, unknown>;

async function fetchProduct(host: string, barcode: string, fields: string): Promise<OffProduct | null> {
  const url = `https://${host}/api/v2/product/${barcode}.json?fields=${fields}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { status?: number; product?: OffProduct };
  return json.status === 1 && json.product ? json.product : null;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function tagList(v: unknown): string[] | null {
  return Array.isArray(v) && v.every((t) => typeof t === 'string') && v.length > 0 ? (v as string[]) : null;
}

function decodeTags(tags: unknown): string {
  if (!Array.isArray(tags)) return '';
  return tags
    .filter((t): t is string => typeof t === 'string')
    .map((t) => (t.includes(':') ? t.slice(t.indexOf(':') + 1) : t).replace(/[-_]/g, ' '))
    .join(', ');
}

function isDrink(quantity: string | null, categories: unknown): boolean {
  if (quantity && /\b\d+(\.\d+)?\s*(ml|cl|l)\b/i.test(quantity)) return true;
  const cats = Array.isArray(categories) ? categories.join(' ').toLowerCase() : '';
  return /beverage|drink|water|juice|soda|cola|lemonade|coffee|tea\b/.test(cats);
}

export function mapFood(barcode: string, p: OffProduct): ProductResult {
  const n = (p.nutriments && typeof p.nutriments === 'object' ? p.nutriments : {}) as Record<string, unknown>;
  const ingredients = str(p.ingredients_text);
  const allergenPanelText = str(p.allergens) ?? (decodeTags(p.allergens_tags) || null);
  const mayContain = str(p.traces) ?? (decodeTags(p.traces_tags) || null);
  const quantity = str(p.quantity);
  const servingQuantity = num(p.serving_quantity);

  // OFF stores caffeine per 100 g in grams.
  const caffeineG = num(n.caffeine_100g);
  const caffeineMg = caffeineG !== undefined ? caffeineG * 1000 : undefined;
  const caffeinePerServingMg =
    caffeineMg !== undefined && servingQuantity !== undefined ? (caffeineMg * servingQuantity) / 100 : undefined;

  const sodiumG = num(n.sodium_100g);

  const food: FoodProduct = {
    name: str(p.product_name) ?? barcode,
    isDrink: isDrink(quantity, p.categories_tags),
    nutrients: {
      fat: num(n.fat_100g),
      saturates: num(n['saturated-fat_100g']),
      sugars: num(n.sugars_100g),
      salt: num(n.salt_100g),
      sodium: sodiumG !== undefined ? sodiumG * 1000 : undefined,
      energyKcal: num(n['energy-kcal_100g']),
      energyKj: num(n['energy-kj_100g']),
      protein: num(n.proteins_100g),
      caffeineMg,
    },
    servingSizeG: servingQuantity,
    caffeinePerServingMg,
    ingredients,
    allergenPanel: allergenPanelText,
    mayContain,
    // The allergen panel is verified only when both the ingredients and the panel were read.
    allergenPanelVerified: Boolean(ingredients && allergenPanelText),
  };

  return {
    barcode,
    source: 'open_food_facts',
    name: food.name,
    brand: str(p.brands),
    kind: 'food',
    imageUrl: str(p.image_front_small_url),
    ingredients,
    categories: tagList(p.categories_tags),
    food,
  };
}

function mapCosmetic(barcode: string, p: OffProduct): ProductResult {
  return {
    barcode,
    source: 'open_beauty_facts',
    name: str(p.product_name) ?? barcode,
    brand: str(p.brands),
    kind: 'cosmetic',
    imageUrl: str(p.image_front_small_url),
    ingredients: str(p.ingredients_text),
    categories: tagList(p.categories_tags),
  };
}

/** Looks up a barcode on Open Food Facts and Open Beauty Facts at once; food wins. */
export async function lookupProduct(barcode: string): Promise<ProductResult | null> {
  const [off, obf] = await Promise.allSettled([
    fetchProduct('world.openfoodfacts.org', barcode, OFF_FIELDS),
    fetchProduct('world.openbeautyfacts.org', barcode, OBF_FIELDS),
  ]);

  if (off.status === 'fulfilled' && off.value) return mapFood(barcode, off.value);
  if (obf.status === 'fulfilled' && obf.value) return mapCosmetic(barcode, obf.value);
  if (off.status === 'rejected' && obf.status === 'rejected') {
    throw new Error('Product database is unreachable');
  }
  return null;
}

/** Most popular products in a category tag, mapped the same way as a barcode lookup. */
export async function searchProducts(category: string, kind: 'food' | 'cosmetic'): Promise<ProductResult[]> {
  const host = kind === 'food' ? 'world.openfoodfacts.org' : 'world.openbeautyfacts.org';
  const fields = kind === 'food' ? OFF_FIELDS : OBF_FIELDS;
  const url = `https://${host}/api/v2/search?categories_tags=${encodeURIComponent(category)}&fields=${fields}&page_size=48&sort_by=popularity_key`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.warn('Product search returned', res.status, category);
      return [];
    }
    const json = (await res.json()) as { products?: OffProduct[] };
    const out: ProductResult[] = [];
    for (const p of json.products ?? []) {
      const code = str(p.code);
      if (!code || !str(p.product_name)) continue;
      out.push(kind === 'food' ? mapFood(code, p) : mapCosmetic(code, p));
    }
    return out;
  } catch (err) {
    console.warn('Product search failed', category, err instanceof Error ? err.message : err);
    return [];
  }
}

export const productLookup: RequestHandler = async (req, res) => {
  const barcode = String(req.params.barcode ?? '').replace(/\D/g, '');
  if (!/^\d{8,14}$/.test(barcode)) {
    res.status(400).json({ error: 'Barcode must be 8 to 14 digits' });
    return;
  }

  try {
    const product = await lookupProduct(barcode);
    if (!product) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.json(product);
  } catch (err) {
    console.error('Product lookup failed', err);
    res.status(502).json({ error: 'Product database is unreachable' });
  }
};

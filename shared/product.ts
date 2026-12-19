import type { FoodProduct } from './foodVerdict';

export type ProductSource = 'open_food_facts' | 'open_beauty_facts' | 'label_photo';

export interface ProductResult {
  barcode: string;
  source: ProductSource;
  name: string;
  brand: string | null;
  kind: 'food' | 'cosmetic';
  imageUrl?: string | null;
  /** Ingredients text: food ingredients or cosmetic INCI list. */
  ingredients: string | null;
  /** Category tags (general to specific), used to source swap candidates. */
  categories?: string[] | null;
  /** Present when kind is food. */
  food?: FoodProduct;
}

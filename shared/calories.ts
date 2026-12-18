// Display-only calories for the nutrient card.
// Never stored, never totalled, never used in a verdict.

import type { FoodProduct } from './foodVerdict';

export interface Calories {
  /** Rounded to the nearest 10. */
  kcal: number;
  /** False when the value is per 100 g because no serving size is known. */
  perServing: boolean;
  servingG: number | null;
}

const round10 = (n: number): number => Math.round(n / 10) * 10;

/**
 * kcal per serving = energy per 100 g x serving size / 100, rounded to the
 * nearest 10. Without a serving size it returns the per-100 g value with
 * perServing false. kJ is divided by 4.184 when kcal is missing.
 */
export function caloriesPerServing(product: FoodProduct): Calories | null {
  const n = product.nutrients;
  const per100 =
    typeof n.energyKcal === 'number'
      ? n.energyKcal
      : typeof n.energyKj === 'number'
        ? n.energyKj / 4.184
        : null;
  if (per100 === null) return null;
  const serving = typeof product.servingSizeG === 'number' && product.servingSizeG > 0 ? product.servingSizeG : null;
  if (serving === null) return { kcal: round10(per100), perServing: false, servingG: null };
  return { kcal: round10((per100 * serving) / 100), perServing: true, servingG: serving };
}

export interface CaloriesView {
  /** True when the Everyone view is shown. */
  everyone: boolean;
  /** True when at least one profile is an adult. */
  anyAdult: boolean;
  /** True when the single shown profile is an adult. */
  shownIsAdult: boolean;
}

/**
 * The line for the nutrient card. Shown only when the shown profile is an
 * adult, or in the Everyone view when at least one profile is an adult.
 * Never on a child's card.
 */
export function caloriesLine(product: FoodProduct, view: CaloriesView): string | null {
  if (view.everyone ? !view.anyAdult : !view.shownIsAdult) return null;
  const c = caloriesPerServing(product);
  if (!c) return null;
  return c.perServing
    ? `About ${c.kcal} kcal per serving (${c.servingG} g)`
    : `About ${c.kcal} kcal per 100 g`;
}

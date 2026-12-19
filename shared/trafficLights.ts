// UK FSA traffic-light bands per 100 g / 100 ml — the plain front-of-pack
// thresholds, no profile rules. Used by the public product page.

import { bandFor, type FoodProduct } from './foodVerdict';

export type LightBand = 'red' | 'amber' | 'green';
export type LightNutrient = 'fat' | 'saturates' | 'sugars' | 'salt';

export interface TrafficLight {
  nutrient: LightNutrient;
  value: number;
  band: LightBand;
}

export const FSA_FOOD_LIMITS: Record<LightNutrient, { amber: number; red: number }> = {
  fat: { amber: 3.0, red: 17.5 },
  saturates: { amber: 1.5, red: 5.0 },
  sugars: { amber: 5.0, red: 22.5 },
  salt: { amber: 0.3, red: 1.5 },
};

export const FSA_DRINK_LIMITS: Record<LightNutrient, { amber: number; red: number }> = {
  fat: { amber: 1.5, red: 8.75 },
  saturates: { amber: 0.75, red: 2.5 },
  sugars: { amber: 2.5, red: 11.25 },
  salt: { amber: 0.3, red: 0.75 },
};

export function trafficLights(food: FoodProduct): TrafficLight[] {
  const limits = food.isDrink ? FSA_DRINK_LIMITS : FSA_FOOD_LIMITS;
  const n = food.nutrients;
  const salt = n.salt ?? (n.sodium != null ? (n.sodium * 2.5) / 1000 : undefined);
  const values: Record<LightNutrient, number | null | undefined> = { fat: n.fat, saturates: n.saturates, sugars: n.sugars, salt };
  const out: TrafficLight[] = [];
  for (const nutrient of ['fat', 'saturates', 'sugars', 'salt'] as const) {
    const v = values[nutrient];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    out.push({ nutrient, value: v, band: bandFor(v, limits[nutrient].amber, limits[nutrient].red) });
  }
  return out;
}

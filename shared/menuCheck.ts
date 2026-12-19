// Event menu checks: guests evaluate each dish in the browser with the shared
// ingredient-based rules. Salt, sugar, fat and calories are never checked for
// menus, and profiles/results are never sent to the server for this feature.
// The word "safe" is never used here.

import { ALLERGY_LABELS, type Allergy, type ProfileData } from './profile';
import type { FoodProduct } from './foodVerdict';
import { firstAllergenMatch, mentionsAllergen, FOOD_PACKS } from './rulepacks/core-food';
import type { PackFinding } from './rulepacks/types';

export interface MenuDish {
  name: string;
  ingredients: string;
  /** Allergen keys (shared/profile.ts ALLERGIES) the kitchen says the dish contains. */
  contains: string[];
  /** Allergen keys the kitchen says it may contain. */
  mayContain: string[];
}

export interface DishCheck {
  status: 'red' | 'amber' | 'green';
  reason: string;
}

/** Server-enforced limits. */
export const MAX_DISHES = 60;
export const MENUS_PER_DAY = 10;
export const MENU_TTL_DAYS = 14;

/** Only the ingredient-based packs run for menus: no nutrients, additives or goals. */
const MENU_PACK_IDS = new Set(['food-allergens', 'food-triggers', 'food-diets', 'food-pregnancy', 'food-children']);
const MENU_PACKS = FOOD_PACKS.filter((p) => MENU_PACK_IDS.has(p.id));

function dishProduct(dish: MenuDish): FoodProduct {
  return {
    name: dish.name,
    isDrink: false,
    // Nutrients are empty on purpose: menus never check salt, sugar, fat or calories.
    nutrients: {},
    servingSizeG: null,
    caffeinePerServingMg: null,
    ingredients: dish.ingredients,
    allergenPanel: null,
    mayContain: null,
    allergenPanelVerified: true,
  };
}

/**
 * One dish, one person. Red: a declared or ingredient-list allergen, a
 * confirmed trigger, a diet clash, or a pregnancy/child ingredient rule.
 * Amber: "Check with the kitchen" — a may-contain match, the kitchen note
 * mentioning one of their allergens, no ingredient list, or a cared-about
 * ingredient finding. Severe allergies never get green.
 */
export function checkDish(dish: MenuDish, profile: ProfileData, nickname: string, kitchenNote: string): DishCheck {
  const product = dishProduct(dish);

  // Declared allergen keys beat ingredient-text matching.
  const declared = profile.allergies.find((a) => dish.contains.includes(a));
  if (declared) return { status: 'red', reason: `Contains ${ALLERGY_LABELS[declared]} (${nickname})` };

  const findings: PackFinding[] = MENU_PACKS.filter((p) => p.appliesTo(profile)).flatMap((p) =>
    p.findings(product, profile),
  );

  const matched = firstAllergenMatch(product, profile);
  if (matched) return { status: 'red', reason: `Contains ${ALLERGY_LABELS[matched]} (${nickname})` };

  const otherRed = findings.find((f) => f.step === 1 && f.status === 'red' && f.code !== 'allergen');
  if (otherRed) return { status: 'red', reason: otherRed.reason };

  const traces = profile.allergies.some((a) => dish.mayContain.includes(a));
  const kitchenMention = profile.allergies.some((a) => mentionsAllergen(kitchenNote, a));
  const unsure = !dish.ingredients.trim();
  const caredFinding = findings.some((f) => f.step === 4 && f.status === 'amber' && f.cared);
  if (traces || kitchenMention || unsure || caredFinding) {
    return { status: 'amber', reason: 'Check with the kitchen' };
  }

  const severe = profile.severeAllergies.find((a) => profile.allergies.includes(a));
  if (severe) {
    return { status: 'amber', reason: `Made without ${ALLERGY_LABELS[severe]}. Ask about cross-contact.` };
  }

  return { status: 'green', reason: `Made without ${nickname}'s allergens and triggers` };
}

// ---------------------------------------------------------------------------
// Shared helpers the server endpoints use (and the tests exercise directly)
// ---------------------------------------------------------------------------

/** Public menu row: everything a guest needs, never the owner id. */
export interface PublicMenu {
  slug: string;
  title: string;
  eventDate: string;
  venueNote: string;
  kitchenNote: string;
  updatedAt: string;
  dishes: MenuDish[];
}

/** Serialises a menu row for the public endpoint; the owner id is dropped. */
export function publicMenuView(menu: {
  /** Present on the row, deliberately ignored: never sent to guests. */
  owner_id?: unknown;
  slug: string;
  title: string;
  event_date: string;
  venue_note: string | null;
  kitchen_note: string | null;
  updated_at: string;
  dishes?: { position: number; name: string; ingredients: string | null; contains: string[] | null; may_contain: string[] | null }[];
}): PublicMenu {
  return {
    slug: menu.slug,
    title: menu.title,
    eventDate: menu.event_date,
    venueNote: menu.venue_note ?? '',
    kitchenNote: menu.kitchen_note ?? '',
    updatedAt: menu.updated_at,
    dishes: (menu.dishes ?? []).map((d) => ({
      name: d.name,
      ingredients: d.ingredients ?? '',
      contains: d.contains ?? [],
      mayContain: d.may_contain ?? [],
    })),
  };
}

/** A menu is gone once today is past event_date + 14 days. */
export function isMenuExpired(eventDate: string, today: Date = new Date()): boolean {
  const expires = new Date(`${eventDate}T00:00:00Z`);
  expires.setUTCDate(expires.getUTCDate() + MENU_TTL_DAYS);
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return expires.getTime() < todayUtc;
}

/** The 61st dish is refused. */
export function canAddDish(currentDishes: number): boolean {
  return currentDishes < MAX_DISHES;
}

/** Ledger ref for a menu unlock: idempotent per household per menu. */
export function menuUnlockRef(menuId: string): string {
  return `menu_unlock:${menuId}`;
}

export interface MenuUnlockResult {
  /** 'demo' = the free sample menu from a demo provider (never charged). */
  status: 'already_unlocked' | 'paid' | 'demo' | 'insufficient';
  balance: number;
}

/** Turns the unlock gate outcome into the endpoint's response. */
export function decideMenuUnlock(result: MenuUnlockResult): { ok: boolean; httpStatus: 200 | 402 } {
  if (result.status === 'insufficient') return { ok: false, httpStatus: 402 };
  return { ok: true, httpStatus: 200 };
}

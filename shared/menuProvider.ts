// Menu providers (future B2B): ingredient catalog -> computed dish allergens,
// kitchen-location flags, the public "healthiyo-menu/v1" snapshot and import
// validation. Pure and unit-tested. Guests always see the stricter of
// declared and computed allergens.

import { ALLERGIES, type Allergy } from './profile';
import { allergensInText } from './rulepacks/core-food';

export const MENU_SNAPSHOT_FORMAT = 'healthiyo-menu/v1';

export const DIET_FLAGS = ['vegan', 'vegetarian', 'halal', 'jain_ok', 'contains_alcohol', 'contains_pork', 'contains_gelatine'] as const;
export const COURSES = ['starter', 'main', 'side', 'dessert', 'drink', 'bread', 'other'] as const;
export const PROVIDER_KINDS = ['restaurant', 'caterer', 'hotel', 'event_venue', 'school', 'airline', 'cloud_kitchen', 'other'] as const;

const ALLERGEN_SET = new Set<string>(ALLERGIES);

function uniqSorted(keys: string[]): string[] {
  return [...new Set(keys.filter((k) => ALLERGEN_SET.has(k)))].sort();
}

export interface CatalogIngredient {
  id: string;
  name: string;
  synonyms?: string[];
  contains?: string[];
  may_contain?: string[];
  diet_flags?: string[];
  e_numbers?: string[];
}

export interface DishComponent {
  ingredient_id?: string | null;
  free_text?: string | null;
  quantity_g?: number | null;
  optional?: boolean;
  removable_on_request?: boolean;
}

export interface LocationFlags {
  name?: string | null;
  shared_fryer?: boolean;
  nuts_in_kitchen?: boolean;
  sesame_in_kitchen?: boolean;
  gluten_free_area?: boolean;
  kitchen_note?: string | null;
}

function catalogMap(catalog: CatalogIngredient[] | Map<string, CatalogIngredient>): Map<string, CatalogIngredient> {
  return catalog instanceof Map ? catalog : new Map(catalog.map((c) => [c.id, c]));
}

/** Union of the components' contains / may_contain (catalog rows or free text matched by the shared allergen terms). */
export function computeDishAllergens(
  components: DishComponent[],
  catalog: CatalogIngredient[] | Map<string, CatalogIngredient>,
): { contains: Allergy[]; mayContain: Allergy[] } {
  const byId = catalogMap(catalog);
  const contains: string[] = [];
  const may: string[] = [];
  for (const comp of components) {
    const ing = comp.ingredient_id ? byId.get(comp.ingredient_id) : undefined;
    if (ing) {
      contains.push(...(ing.contains ?? []));
      may.push(...(ing.may_contain ?? []));
    } else if (comp.free_text && comp.free_text.trim()) {
      contains.push(...allergensInText(comp.free_text));
    }
  }
  const c = uniqSorted(contains) as Allergy[];
  const m = (uniqSorted(may) as Allergy[]).filter((k) => !c.includes(k));
  return { contains: c, mayContain: m };
}

/** allergen_mismatch: the computed contains has a key the provider did not declare. */
export function hasAllergenMismatch(computedContains: string[], declaredContains: string[]): boolean {
  return computedContains.some((k) => !declaredContains.includes(k));
}

/** The stricter of declared and computed: always the union, never less than declared. */
export function stricterAllergens(
  declared: { contains: string[]; mayContain: string[] },
  computed: { contains: string[]; mayContain: string[] },
): { contains: string[]; mayContain: string[] } {
  const contains = uniqSorted([...declared.contains, ...computed.contains]);
  const mayContain = uniqSorted([...declared.mayContain, ...computed.mayContain]).filter((k) => !contains.includes(k));
  return { contains, mayContain };
}

interface FryerDish {
  contains: string[];
  uses_shared_fryer?: boolean;
}

/** The shared fryer's allergens: gluten, plus anything other fried dishes contain. */
export function fryerAllergens(dishes: FryerDish[]): string[] {
  const fried = dishes.filter((d) => d.uses_shared_fryer);
  if (fried.length === 0) return [];
  return uniqSorted(['gluten', ...fried.flatMap((d) => d.contains ?? [])]);
}

/** May-contain keys the location's kitchen flags add to one dish. */
export function locationMayContain(dish: FryerDish, allDishes: FryerDish[], location: LocationFlags): string[] {
  const add: string[] = [];
  if (location.nuts_in_kitchen) add.push('peanut', 'tree_nuts');
  if (location.sesame_in_kitchen) add.push('sesame');
  if (location.shared_fryer && dish.uses_shared_fryer) add.push(...fryerAllergens(allDishes));
  return uniqSorted(add).filter((k) => !(dish.contains ?? []).includes(k));
}

/** Components marked removable_on_request, by display name. Listed to guests, never lower a verdict. */
export function removableComponentNames(
  components: DishComponent[],
  catalog: CatalogIngredient[] | Map<string, CatalogIngredient>,
): string[] {
  const byId = catalogMap(catalog);
  const names: string[] = [];
  for (const comp of components) {
    if (!comp.removable_on_request) continue;
    const name = comp.ingredient_id ? byId.get(comp.ingredient_id)?.name : comp.free_text;
    if (name && name.trim()) names.push(name.trim());
  }
  return names;
}

export interface ProviderInfo {
  name: string;
  kind: string;
  city: string | null;
  verified: boolean;
  is_demo: boolean;
}

export interface SnapshotDishInput {
  section?: string | null;
  name: string;
  description?: string | null;
  course?: string | null;
  ingredients_text?: string | null;
  contains: string[];
  may_contain: string[];
  diet_tags?: string[];
  serving_g?: number | null;
  kcal_per_serving?: number | null;
  price_minor?: number | null;
  currency?: string | null;
  cross_contact_note?: string | null;
  can_be_made_without?: string[];
  uses_shared_fryer?: boolean;
}

export interface MenuSnapshotDish {
  name: string;
  description: string | null;
  course: string | null;
  ingredients_text: string | null;
  contains: string[];
  may_contain: string[];
  diet_tags: string[];
  serving_g: number | null;
  kcal_per_serving: number | null;
  price_minor?: number | null;
  currency?: string | null;
  cross_contact_note: string | null;
  can_be_made_without: string[];
}

export interface MenuSnapshot {
  format: typeof MENU_SNAPSHOT_FORMAT;
  title: string;
  version: number;
  updated_at: string;
  language: string;
  provider: { name: string; kind: string; city: string | null; verified: boolean; is_demo: boolean } | null;
  location: {
    name: string | null;
    shared_fryer: boolean;
    nuts_in_kitchen: boolean;
    sesame_in_kitchen: boolean;
    gluten_free_area: boolean;
    kitchen_note: string | null;
  };
  sections: { title: string; dishes: MenuSnapshotDish[] }[];
}

/** Public JSON snapshot ("healthiyo-menu/v1"). Carries no owner or member ids. */
export function buildMenuSnapshot(
  menu: { title: string; version: number; updated_at?: string | null; language?: string | null },
  dishes: SnapshotDishInput[],
  location: LocationFlags,
  provider: ProviderInfo | null,
): MenuSnapshot {
  const fryerInput = dishes.map((d) => ({ contains: d.contains ?? [], uses_shared_fryer: d.uses_shared_fryer }));
  const sections = new Map<string, MenuSnapshotDish[]>();
  for (const d of dishes) {
    const contains = uniqSorted(d.contains ?? []);
    const extraMay = locationMayContain({ contains, uses_shared_fryer: d.uses_shared_fryer }, fryerInput, location);
    const mayContain = uniqSorted([...(d.may_contain ?? []), ...extraMay]).filter((k) => !contains.includes(k));
    const section = d.section?.trim() || 'Menu';
    const dish: MenuSnapshotDish = {
      name: d.name,
      description: d.description ?? null,
      course: d.course ?? null,
      ingredients_text: d.ingredients_text ?? null,
      contains,
      may_contain: mayContain,
      diet_tags: d.diet_tags ?? [],
      serving_g: d.serving_g ?? null,
      kcal_per_serving: d.kcal_per_serving ?? null,
      cross_contact_note: d.cross_contact_note ?? null,
      can_be_made_without: d.can_be_made_without ?? [],
    };
    if (d.price_minor !== null && d.price_minor !== undefined) {
      dish.price_minor = d.price_minor;
      dish.currency = d.currency ?? null;
    }
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section)!.push(dish);
  }
  return {
    format: MENU_SNAPSHOT_FORMAT,
    title: menu.title,
    version: menu.version,
    updated_at: menu.updated_at ?? new Date().toISOString(),
    language: menu.language ?? 'en',
    provider: provider
      ? {
          name: provider.name,
          kind: provider.kind,
          city: provider.city,
          verified: provider.verified,
          is_demo: provider.is_demo,
        }
      : null,
    location: {
      name: location.name ?? null,
      shared_fryer: Boolean(location.shared_fryer),
      nuts_in_kitchen: Boolean(location.nuts_in_kitchen),
      sesame_in_kitchen: Boolean(location.sesame_in_kitchen),
      gluten_free_area: Boolean(location.gluten_free_area),
      kitchen_note: location.kitchen_note ?? null,
    },
    sections: [...sections.entries()].map(([title, list]) => ({ title, dishes: list })),
  };
}

/** SHA-256 hex of the snapshot JSON. */
export async function contentHash(snapshot: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Import validation (POST /api/provider/:id/menus/import)
// ---------------------------------------------------------------------------

export interface ImportedMenu {
  title: string;
  language: string;
  provider: ProviderInfo;
  location: LocationFlags;
  dishes: (SnapshotDishInput & { section: string })[];
}

type Fail = { ok: false; error: string };
type Ok<T> = { ok: true; value: T };

function isStr(v: unknown, min: number, max: number): v is string {
  return typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
}

function isStrOrNull(v: unknown, max: number): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.length <= max);
}

function isIntOrNull(v: unknown, min: number): boolean {
  return v === null || v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= min);
}

function allergenKeys(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const k of v) {
    if (typeof k !== 'string' || !ALLERGEN_KEYS.has(k)) return null;
    out.push(k);
  }
  return uniqSorted(out);
}

const ALLERGEN_KEYS = ALLERGEN_SET;

/** Validates a "healthiyo-menu/v1" JSON document. Unknown allergen keys are rejected. */
export function validateMenuImport(raw: unknown): Ok<ImportedMenu> | Fail {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Not a menu document' };
  const doc = raw as Record<string, unknown>;
  if (doc.format !== MENU_SNAPSHOT_FORMAT) return { ok: false, error: `Expected format ${MENU_SNAPSHOT_FORMAT}` };
  if (!isStr(doc.title, 1, 80)) return { ok: false, error: 'title must be 1 to 80 characters' };
  const language = typeof doc.language === 'string' && /^[a-z]{2}$/.test(doc.language) ? doc.language : 'en';

  const p = doc.provider as Record<string, unknown> | undefined;
  if (!p || typeof p !== 'object') return { ok: false, error: 'provider is required' };
  if (!isStr(p.name, 1, 80)) return { ok: false, error: 'provider.name must be 1 to 80 characters' };
  if (typeof p.kind !== 'string' || !(PROVIDER_KINDS as readonly string[]).includes(p.kind)) return { ok: false, error: 'provider.kind is not valid' };
  if (!isStrOrNull(p.city, 80)) return { ok: false, error: 'provider.city is not valid' };

  const locRaw = (doc.location ?? {}) as Record<string, unknown>;
  if (typeof locRaw !== 'object' || locRaw === null) return { ok: false, error: 'location is not valid' };
  if (!isStrOrNull(locRaw.name, 80)) return { ok: false, error: 'location.name is not valid' };
  if (!isStrOrNull(locRaw.kitchen_note, 300)) return { ok: false, error: 'location.kitchen_note is too long' };

  if (!Array.isArray(doc.sections) || doc.sections.length === 0 || doc.sections.length > 30) {
    return { ok: false, error: 'sections must be 1 to 30 sections' };
  }

  const dishes: (SnapshotDishInput & { section: string })[] = [];
  for (const s of doc.sections as unknown[]) {
    if (!s || typeof s !== 'object') return { ok: false, error: 'section is not valid' };
    const sec = s as Record<string, unknown>;
    if (!isStr(sec.title, 1, 60)) return { ok: false, error: 'section.title must be 1 to 60 characters' };
    if (!Array.isArray(sec.dishes) || sec.dishes.length === 0) return { ok: false, error: `section "${sec.title}" has no dishes` };
    for (const dRaw of sec.dishes as unknown[]) {
      if (!dRaw || typeof dRaw !== 'object') return { ok: false, error: 'dish is not valid' };
      const d = dRaw as Record<string, unknown>;
      if (!isStr(d.name, 1, 80)) return { ok: false, error: 'dish.name must be 1 to 80 characters' };
      if (!isStrOrNull(d.description, 300)) return { ok: false, error: `dish "${d.name}": description is too long` };
      if (d.course !== null && d.course !== undefined && (typeof d.course !== 'string' || !(COURSES as readonly string[]).includes(d.course))) {
        return { ok: false, error: `dish "${d.name}": course is not valid` };
      }
      if (!isStrOrNull(d.ingredients_text, 2000)) return { ok: false, error: `dish "${d.name}": ingredients_text is too long` };
      const contains = allergenKeys(d.contains ?? []);
      if (!contains) return { ok: false, error: `dish "${d.name}": unknown allergen key in contains` };
      const may = allergenKeys(d.may_contain ?? []);
      if (!may) return { ok: false, error: `dish "${d.name}": unknown allergen key in may_contain` };
      const dietTags = Array.isArray(d.diet_tags) ? d.diet_tags : [];
      if (!dietTags.every((t) => typeof t === 'string' && (DIET_FLAGS as readonly string[]).includes(t))) {
        return { ok: false, error: `dish "${d.name}": unknown diet tag` };
      }
      if (!isIntOrNull(d.serving_g, 0) || !isIntOrNull(d.kcal_per_serving, 0) || !isIntOrNull(d.price_minor, 0)) {
        return { ok: false, error: `dish "${d.name}": numbers must be whole and not negative` };
      }
      if (!isStrOrNull(d.cross_contact_note, 300)) return { ok: false, error: `dish "${d.name}": cross_contact_note is too long` };
      const canBe = Array.isArray(d.can_be_made_without) ? d.can_be_made_without.filter((x): x is string => typeof x === 'string' && x.length <= 80) : [];
      dishes.push({
        section: sec.title.trim(),
        name: d.name.trim(),
        description: typeof d.description === 'string' ? d.description : null,
        course: typeof d.course === 'string' ? d.course : null,
        ingredients_text: typeof d.ingredients_text === 'string' ? d.ingredients_text : null,
        contains,
        may_contain: may,
        diet_tags: dietTags as string[],
        serving_g: typeof d.serving_g === 'number' ? d.serving_g : null,
        kcal_per_serving: typeof d.kcal_per_serving === 'number' ? d.kcal_per_serving : null,
        price_minor: typeof d.price_minor === 'number' ? d.price_minor : null,
        currency: typeof d.currency === 'string' && d.currency.length === 3 ? d.currency : null,
        cross_contact_note: typeof d.cross_contact_note === 'string' ? d.cross_contact_note : null,
        can_be_made_without: canBe,
        uses_shared_fryer: d.uses_shared_fryer === true,
      });
    }
  }
  if (dishes.length > 60) return { ok: false, error: 'A menu can hold at most 60 dishes' };

  return {
    ok: true,
    value: {
      title: doc.title.trim(),
      language,
      provider: {
        name: p.name.trim(),
        kind: p.kind,
        city: typeof p.city === 'string' ? p.city : null,
        verified: p.verified === true,
        is_demo: p.is_demo === true,
      },
      location: {
        name: typeof locRaw.name === 'string' ? locRaw.name : null,
        shared_fryer: locRaw.shared_fryer === true,
        nuts_in_kitchen: locRaw.nuts_in_kitchen === true,
        sesame_in_kitchen: locRaw.sesame_in_kitchen === true,
        gluten_free_area: locRaw.gluten_free_area === true,
        kitchen_note: typeof locRaw.kitchen_note === 'string' ? locRaw.kitchen_note : null,
      },
      dishes,
    },
  };
}

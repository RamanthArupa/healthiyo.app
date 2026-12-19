import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMenuSnapshot,
  computeDishAllergens,
  hasAllergenMismatch,
  locationMayContain,
  removableComponentNames,
  stricterAllergens,
  validateMenuImport,
  type CatalogIngredient,
} from './menuProvider';
import { decideMenuUnlock, checkDish } from './menuCheck';
import { emptyProfileData } from './profile';

const CATALOG: CatalogIngredient[] = [
  { id: 'i-tahini', name: 'Tahini', contains: ['sesame'] },
  { id: 'i-ghee', name: 'Ghee', contains: ['milk'] },
  { id: 'i-cashew', name: 'Cashew garnish', contains: ['tree_nuts'] },
  { id: 'i-bread', name: 'Breadcrumbs', contains: ['gluten'] },
  { id: 'i-prawn', name: 'Prawns', contains: ['shellfish'] },
];

test('union rule: guests always see the stricter of declared and computed', () => {
  const merged = stricterAllergens(
    { contains: ['milk'], mayContain: ['egg'] },
    { contains: ['gluten'], mayContain: ['soy', 'milk'] },
  );
  assert.deepEqual(merged.contains, ['gluten', 'milk']);
  assert.deepEqual(merged.mayContain, ['egg', 'soy']);
});

test('computed allergens union the components (catalog rows and free text)', () => {
  const computed = computeDish();
  assert.deepEqual(computed.contains, ['gluten', 'milk', 'sesame', 'tree_nuts']);
  assert.deepEqual(computed.mayContain, []);
});

function computeDish() {
  return computeDishAllergens(
    [
      { ingredient_id: 'i-tahini' },
      { ingredient_id: 'i-ghee' },
      { ingredient_id: 'i-cashew', removable_on_request: true },
      { free_text: 'wheat flour' },
      { free_text: 'mayo' }, // not an allergen term
    ],
    CATALOG,
  );
}

test('mismatch flag: computed contains has a key the provider did not declare', () => {
  assert.equal(hasAllergenMismatch(['gluten'], []), true);
  assert.equal(hasAllergenMismatch(['gluten', 'milk'], ['milk']), true);
  assert.equal(hasAllergenMismatch(['gluten'], ['gluten', 'milk']), false);
  // Falafel-style: declared empty, computed gluten.
  const computed = computeDishAllergens([{ ingredient_id: 'i-bread' }], CATALOG);
  assert.equal(hasAllergenMismatch(computed.contains, []), true);
});

test('location flags add may_contain: nuts, sesame and the shared fryer', () => {
  const dishes = [
    { contains: ['gluten', 'molluscs'], uses_shared_fryer: true }, // calamari
    { contains: [], uses_shared_fryer: true }, // falafel (fryer only)
    { contains: ['milk'], uses_shared_fryer: false }, // paneer
  ];
  const location = { nuts_in_kitchen: true, sesame_in_kitchen: true, shared_fryer: true };
  // Every dish gets nuts; sesame too.
  assert.deepEqual(locationMayContain(dishes[2], dishes, location), ['peanut', 'sesame', 'tree_nuts']);
  // Fried dishes also get the fryer's allergens: gluten plus what other fried dishes contain.
  assert.deepEqual(locationMayContain(dishes[1], dishes, location), ['gluten', 'molluscs', 'peanut', 'sesame', 'tree_nuts']);
  // The calamari already declares gluten and molluscs, so only the kitchen-flag traces are added.
  assert.deepEqual(locationMayContain(dishes[0], dishes, location), ['peanut', 'sesame', 'tree_nuts']);
  // No fryer flag: no fryer allergens.
  assert.deepEqual(locationMayContain(dishes[1], dishes, { nuts_in_kitchen: false, sesame_in_kitchen: false, shared_fryer: false }), []);
});

test('removable components are listed but never lower a verdict', () => {
  const components = [
    { ingredient_id: 'i-prawn' },
    { ingredient_id: 'i-cashew', removable_on_request: true },
  ];
  assert.deepEqual(removableComponentNames(components, CATALOG), ['Cashew garnish']);

  const profile = { ...emptyProfileData('adult'), allergies: ['tree_nuts' as const] };
  const dish = { name: 'Prawn biryani', ingredients: 'Prawns, cashew garnish', contains: ['shellfish', 'tree_nuts'], mayContain: [] };
  const without = { ...dish, ingredients: 'Prawns', contains: ['shellfish'] };
  // With the removable cashew still listed, a tree-nut allergy is red; the label never lowers it.
  assert.equal(checkDish(dish, profile, 'Me', '').status, 'red');
  assert.notEqual(checkDish(without, profile, 'Me', '').status, 'red');
});

test('buildMenuSnapshot is healthiyo-menu/v1, applies location flags and carries no ids', () => {
  const snapshot = buildMenuSnapshot(
    { title: 'Demo', version: 1, updated_at: '2026-12-19T10:00:00Z' },
    [
      { section: 'Starters', name: 'Falafel', contains: ['gluten'], may_contain: [], uses_shared_fryer: true, diet_tags: ['vegan'], kcal_per_serving: 260, serving_g: 140 },
      { section: 'Mains', name: 'Paneer', contains: ['milk'], may_contain: [], price_minor: 2500, currency: 'AED', can_be_made_without: ['Cashew garnish'] },
    ],
    { name: 'Kitchen', shared_fryer: true, nuts_in_kitchen: true, kitchen_note: 'Nuts here' },
    { name: 'Demo Kitchen', kind: 'restaurant', city: 'Dubai', verified: false, is_demo: true },
  );
  assert.equal(snapshot.format, 'healthiyo-menu/v1');
  assert.deepEqual(snapshot.sections.map((s) => s.title), ['Starters', 'Mains']);
  const falafel = snapshot.sections[0].dishes[0];
  assert.deepEqual(falafel.may_contain, ['peanut', 'tree_nuts']);
  const paneer = snapshot.sections[1].dishes[0];
  assert.deepEqual(paneer.may_contain, ['peanut', 'tree_nuts']);
  assert.equal(paneer.price_minor, 2500);
  assert.deepEqual(paneer.can_be_made_without, ['Cashew garnish']);
  assert.equal(falafel.price_minor, undefined);
  assert.equal(snapshot.provider?.is_demo, true);
  const json = JSON.stringify(snapshot);
  for (const forbidden of ['owner', 'user_id', 'member', 'email']) {
    assert.ok(!json.includes(forbidden), `snapshot must not contain ${forbidden}`);
  }
});

const VALID_DOC = {
  format: 'healthiyo-menu/v1',
  title: 'Test menu',
  provider: { name: 'Test Kitchen', kind: 'restaurant', city: 'Dubai' },
  location: { name: 'Branch 1', nuts_in_kitchen: true },
  sections: [
    { title: 'Starters', dishes: [{ name: 'Hummus', contains: ['sesame'], may_contain: [], diet_tags: ['vegan'], ingredients_text: 'Chickpeas, tahini' }] },
  ],
};

test('import validation rejects unknown allergen keys', () => {
  assert.equal(validateMenuImport(VALID_DOC).ok, true);
  const bad = { ...VALID_DOC, sections: [{ title: 'Starters', dishes: [{ name: 'Hummus', contains: ['unicorn'], may_contain: [] }] }] };
  const res = validateMenuImport(bad);
  assert.equal(res.ok, false);
  if (!res.ok) assert.match(res.error, /unknown allergen key/);
  assert.equal(validateMenuImport({ ...VALID_DOC, format: 'other' }).ok, false);
});

test('demo unlock is free and other menus still charge once', () => {
  assert.deepEqual(decideMenuUnlock({ status: 'demo', balance: 7 }), { ok: true, httpStatus: 200 });
  assert.deepEqual(decideMenuUnlock({ status: 'paid', balance: 6 }), { ok: true, httpStatus: 200 });
  assert.deepEqual(decideMenuUnlock({ status: 'already_unlocked', balance: 6 }), { ok: true, httpStatus: 200 });
  assert.deepEqual(decideMenuUnlock({ status: 'insufficient', balance: 0 }), { ok: false, httpStatus: 402 });

  const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/0007_menu_providers.sql'), 'utf8');
  assert.match(sql, /is_demo = true/);
  assert.match(sql, /'status', 'demo'/);
  // Demo check happens before the paid branch: it returns without charging.
  assert.ok(sql.indexOf("'status', 'demo'") < sql.indexOf("'menu_unlock'"));
});

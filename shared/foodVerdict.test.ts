import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProfileData, normalizeProfileData, type ProfileData } from './profile';
import { evaluateFood, thresholdsFor, bandFor, findAdditives, type FoodProduct } from './foodVerdict';

function profile(patch: Partial<ProfileData> = {}): ProfileData {
  return { ...emptyProfileData('adult'), ...patch };
}

function product(patch: Partial<FoodProduct> = {}): FoodProduct {
  return {
    name: 'Test product',
    isDrink: false,
    nutrients: { fat: 1, saturates: 0.5, sugars: 2, salt: 0.1 },
    ingredients: 'water, wheat flour, sugar, salt',
    allergenPanel: 'Contains: wheat',
    mayContain: null,
    allergenPanelVerified: true,
    ...patch,
  };
}

const ME = profile({ conditions: ['high_bp'] });
const DAD = profile({ conditions: ['diabetes'] });
const sonResult = normalizeProfileData({
  ageBand: '4_6',
  conditions: ['eczema'],
  triggerFoods: [{ food: 'milk', status: 'suspected' }],
});
if (!sonResult.ok) throw new Error('demo Son profile should be valid');
const SON: ProfileData = sonResult.data;

// --- Nutrient bands ---------------------------------------------------------

test('nutrient bands use UK FSA thresholds and strict above-the-line comparison', () => {
  assert.equal(bandFor(3.0, 3.0, 17.5), 'green');
  assert.equal(bandFor(3.01, 3.0, 17.5), 'amber');
  assert.equal(bandFor(17.5, 3.0, 17.5), 'amber');
  assert.equal(bandFor(17.51, 3.0, 17.5), 'red');
});

test('drinks use the drink threshold columns', () => {
  const t = thresholdsFor(profile(), true);
  assert.deepEqual(t.limits.sugars, { amber:2.5, red: 11.25 });
  assert.deepEqual(t.limits.salt, { amber: 0.3, red: 0.75 });
  const food = thresholdsFor(profile(), false);
  assert.deepEqual(food.limits.sugars, { amber: 5.0, red: 22.5 });
  assert.deepEqual(food.limits.salt, { amber: 0.3, red: 1.5 });
});

test('sodium only is converted to salt and the working is shown', () => {
  const v = evaluateFood(product({ nutrients: { sodium: 400, sugars: 2 } }), profile());
  assert.equal(v.saltWorking, 'Sodium 400 mg × 2.5 ÷ 1000 = 1 g salt');
  const salt = v.nutrients.find((r) => r.nutrient === 'salt');
  assert.ok(salt);
  assert.equal(salt.value, 1);
});

test('1.6 g salt is red for high blood pressure and amber for everyone else', () => {
  const p = product({ nutrients: { salt: 1.6, sugars: 1 }, ingredients: 'water', allergenPanel: null });
  const me = evaluateFood(p, ME);
  assert.equal(me.status, 'red');
  assert.equal(me.code, 'nutrient_red_cared');
  assert.match(me.reason, /Salt is high/);

  const other = evaluateFood(p, profile());
  assert.equal(other.status, 'amber');
  assert.equal(other.code, 'nutrient_red');
});

test('kidney condition lowers salt red line to 0.8', () => {
  const p = product({ nutrients: { salt: 0.9 }, ingredients: 'water', allergenPanel: null });
  assert.equal(evaluateFood(p, profile({ conditions: ['kidney'] })).status, 'red');
  assert.notEqual(evaluateFood(p, profile()).status, 'red');
  const higher = product({ nutrients: { salt: 1.6 }, ingredients: 'water', allergenPanel: null });
  assert.equal(evaluateFood(higher, profile({ conditions: ['kidney'] })).status, 'red');
  assert.equal(evaluateFood(higher, profile()).status, 'amber');
});

test('diabetes lowers sugars amber to 2.5 and red to 10', () => {
  const p = product({ nutrients: { sugars: 12 }, ingredients: 'water', allergenPanel: null });
  assert.equal(evaluateFood(p, DAD).status, 'red');
  assert.equal(evaluateFood(p, DAD).code, 'nutrient_red_cared');
  const amber = evaluateFood(product({ nutrients: { sugars: 3 }, ingredients: 'water', allergenPanel: null }), DAD);
  assert.equal(amber.status, 'amber');
  assert.equal(amber.code, 'nutrient_amber');
  const ok = evaluateFood(product({ nutrients: { sugars: 2.5 }, ingredients: 'water', allergenPanel: null }), DAD);
  assert.equal(ok.status, 'green');
});

test('cholesterol or heart disease lowers saturates red to 3.0 and amber to 1.0', () => {
  const p = profile({ conditions: ['cholesterol_heart'] });
  assert.equal(evaluateFood(product({ nutrients: { saturates: 3.5 } }), p).status, 'red');
  assert.equal(evaluateFood(product({ nutrients: { saturates: 1.2 } }), p).status, 'amber');
  assert.equal(evaluateFood(product({ nutrients: { saturates: 0.8 } }), p).status, 'green');
});

test('profile overrides always take the lower of the two numbers', () => {
  // Drink sugars base red is 11.25; diabetes red is 10 -> 10 wins.
  const t = thresholdsFor(DAD, true);
  assert.equal(t.limits.sugars.red, 10);
  // Drink salt base red is 0.75; high BP red is 1.0 -> 0.75 wins.
  assert.equal(thresholdsFor(ME, true).limits.salt.red, 0.75);
});

test('children care about salt and sugars, so a red sugar is red for a child', () => {
  const child = profile({ ageBand: '4_6' });
  const v = evaluateFood(product({ nutrients: { sugars: 30 }, ingredients: 'water', allergenPanel: null }), child);
  assert.equal(v.status, 'red');
  assert.equal(v.code, 'nutrient_red_cared');
});

// --- Step 1: red ------------------------------------------------------------

test('declared allergen on the panel is red', () => {
  const p = profile({ allergies: ['milk'] });
  const v = evaluateFood(product({ ingredients: 'water, sugar', allergenPanel: 'Contains: milk' }), p);
  assert.equal(v.status, 'red');
  assert.equal(v.code, 'allergen');
  assert.match(v.reason, /Milk allergy/);
});

test('allergen words in ingredients are red for each allergen family', () => {
  const cases: [ProfileData['allergies'][number], string][] = [
    ['gluten', 'wheat flour, water'],
    ['milk', 'cream, sugar'],
    ['egg', 'egg white, sugar'],
  ];
  for (const [allergy, ingredients] of cases) {
    const v = evaluateFood(product({ ingredients, allergenPanel: null }), profile({ allergies: [allergy] }));
    assert.equal(v.status, 'red', `${allergy} should be red`);
    assert.equal(v.code, 'allergen');
  }
  const more: [ProfileData['allergies'][number], string][] = [
    ['peanut', 'groundnut oil'],
    ['tree_nuts', 'almond flour'],
    ['soy', 'soya lecithin'],
    ['sesame', 'tahini'],
    ['fish', 'anchovy extract'],
    ['shellfish', 'prawn crackers'],
  ];
  for (const [allergy, ingredients] of more) {
    const v = evaluateFood(product({ ingredients, allergenPanel: null }), profile({ allergies: [allergy] }));
    assert.equal(v.status, 'red', `${allergy} should be red`);
  }
});

test('false friends are ignored: buckwheat, gluten-free, dairy-free', () => {
  const p = profile({ allergies: ['gluten', 'milk'] });
  const v = evaluateFood(
    product({ ingredients: 'buckwheat flour, gluten-free oats, dairy-free creamer, water', allergenPanel: null }),
    p,
  );
  assert.notEqual(v.status, 'red');
});

test('milk ignores coconut milk, cocoa butter, peanut butter, plant milks and cream of tartar', () => {
  const p = profile({ allergies: ['milk'] });
  for (const ing of [
    'coconut milk, sugar',
    'cocoa butter, sugar',
    'peanut butter, salt',
    'almond milk, sugar',
    'oat milk, sugar',
    'soy milk, sugar',
    'cream of tartar, sugar',
  ]) {
    const v = evaluateFood(product({ ingredients: ing, allergenPanel: null }), p);
    assert.notEqual(v.status, 'red', ing);
  }
  assert.equal(evaluateFood(product({ ingredients: 'whole milk, sugar', allergenPanel: null }), p).status, 'red');
  assert.equal(evaluateFood(product({ ingredients: 'milkfat, sugar', allergenPanel: null }), p).status, 'red');
});

test('milk butter: no match inside butternut or after shea/cocoa/nut/peanut/almond/cashew/apple', () => {
  const p = profile({ allergies: ['milk'] });
  for (const ing of [
    'butternut squash, water',
    'shea butter, sugar',
    'cocoa butter, sugar',
    'nut butter, salt',
    'peanut butter, salt',
    'almond butter, salt',
    'cashew butter, salt',
    'apple butter, sugar',
  ]) {
    const v = evaluateFood(product({ ingredients: ing, allergenPanel: null }), p);
    assert.notEqual(v.status, 'red', ing);
  }
  // Real butter is still a whole-word match and goes red.
  for (const ing of ['butter, sugar', 'unsalted butter, water']) {
    assert.equal(evaluateFood(product({ ingredients: ing, allergenPanel: null }), p).status, 'red', ing);
  }
});

test('gluten malt: whole word or malted only, never inside maltodextrin, maltitol or maltose', () => {
  const p = profile({ allergies: ['gluten'] });
  for (const ing of ['maltodextrin, sugar', 'maltitol, sugar', 'maltose, sugar']) {
    const v = evaluateFood(product({ ingredients: ing, allergenPanel: null }), p);
    assert.notEqual(v.status, 'red', ing);
  }
  for (const ing of ['barley malt extract, sugar', 'malt extract, water', 'malt vinegar, salt', 'malted barley, water']) {
    const v = evaluateFood(product({ ingredients: ing, allergenPanel: null }), p);
    assert.equal(v.status, 'red', ing);
  }
});

test('halal ham: whole word only, not hamamelis, graham, shami or champagne', () => {
  const p = profile({ diets: ['halal'] });
  for (const ing of ['hamamelis water, sugar', 'graham flour, sugar', 'shami spice, salt']) {
    const v = evaluateFood(product({ ingredients: ing, allergenPanel: null }), p);
    assert.notEqual(v.status, 'red', ing);
  }
  const veg = profile({ diets: ['vegetarian'] });
  for (const ing of ['champagne vinegar, water', 'hamamelis, sugar']) {
    assert.notEqual(evaluateFood(product({ ingredients: ing, allergenPanel: null }), veg).status, 'red', ing);
  }
  assert.equal(evaluateFood(product({ ingredients: 'smoked ham, salt', allergenPanel: null }), p).status, 'red');
});

test('egg ignores eggplant but still flags egg', () => {
  const p = profile({ allergies: ['egg'] });
  const v = evaluateFood(product({ ingredients: 'eggplant, olive oil, salt', allergenPanel: null }), p);
  assert.notEqual(v.status, 'red');
  assert.equal(evaluateFood(product({ ingredients: 'egg, sugar', allergenPanel: null }), p).status, 'red');
});

test('confirmed trigger food in ingredients is red; suspected is not red', () => {
  const confirmed = normalizeProfileData({
    ageBand: '4_6',
    conditions: ['eczema'],
    triggerFoods: [{ food: 'milk', status: 'confirmed' }],
  });
  assert.ok(confirmed.ok);
  const v = evaluateFood(product({ ingredients: 'milk, sugar, water', allergenPanel: null }), confirmed.data);
  assert.equal(v.status, 'red');
  assert.equal(v.code, 'trigger_confirmed');

  const v2 = evaluateFood(product({ ingredients: 'milk, sugar, water', allergenPanel: null }), SON);
  assert.equal(v2.status, 'amber');
  assert.equal(v2.code, 'trigger_suspected');
  assert.match(v2.reason, /talk to a doctor before cutting it out/i);
});

test('diet clashes: vegan', () => {
  const p = profile({ diets: ['vegan'] });
  for (const ing of ['honey, water', 'beeswax', 'shellac', 'carmine', 'chicken breast', 'cheese', 'egg yolk', 'fish sauce']) {
    const v = evaluateFood(product({ ingredients: ing, allergenPanel: null }), p);
    assert.equal(v.status, 'red', ing);
    assert.equal(v.code, 'diet_vegan');
  }
  assert.notEqual(evaluateFood(product({ ingredients: 'coconut milk, oats', allergenPanel: null }), p).status, 'red');
});

test('diet clashes: vegetarian', () => {
  const p = profile({ diets: ['vegetarian'] });
  for (const ing of ['gelatine', 'rennet', 'beef stock', 'prawns', 'salmon']) {
    assert.equal(evaluateFood(product({ ingredients: ing, allergenPanel: null }), p).status, 'red', ing);
  }
  assert.notEqual(evaluateFood(product({ ingredients: 'milk, eggs, water', allergenPanel: null }), p).status, 'red');
});

test('diet clashes: halal (pork, unstated gelatine, alcohol; qualified gelatine ok)', () => {
  const p = profile({ diets: ['halal'] });
  for (const ing of ['pork', 'lard', 'ham', 'bacon', 'gelatine', 'beer', 'wine']) {
    assert.equal(evaluateFood(product({ ingredients: ing, allergenPanel: null }), p).status, 'red', ing);
  }
  for (const ing of ['halal gelatine', 'beef gelatine', 'chicken gelatin', 'vegetable gelatine']) {
    assert.notEqual(evaluateFood(product({ ingredients: ing, allergenPanel: null }), p).status, 'red', ing);
  }
  assert.notEqual(evaluateFood(product({ ingredients: 'alcohol-free beer, water', allergenPanel: null }), p).status, 'red');
});

test('pregnancy: alcohol, raw milk, raw fish and caffeine over 150 mg per serving', () => {
  const p = profile({ pregnant: true });
  for (const ing of ['beer, water', 'raw milk, sugar', 'sushi, rice', 'raw fish, salt']) {
    assert.equal(evaluateFood(product({ ingredients: ing, allergenPanel: null }), p).status, 'red', ing);
  }
  const caffeinated = evaluateFood(
    product({ ingredients: 'water', allergenPanel: null, nutrients: { sugars: 1 }, caffeinePerServingMg: 160 }),
    p,
  );
  assert.equal(caffeinated.status, 'red');
  assert.equal(caffeinated.code, 'pregnant_caffeine');
  const ok = evaluateFood(
    product({ ingredients: 'water', allergenPanel: null, nutrients: { sugars: 1 }, caffeinePerServingMg: 150 }),
    p,
  );
  assert.notEqual(ok.status, 'red');
});

test('children: honey is red for under-1s only, not for older children', () => {
  const honey = product({ ingredients: 'honey, water', allergenPanel: null, nutrients: { sugars: 20 } });
  const baby = evaluateFood(honey, profile({ ageBand: 'under_1' }));
  assert.equal(baby.status, 'red');
  assert.equal(baby.code, 'child_honey');
  const older = evaluateFood(honey, profile({ ageBand: '1_3' }));
  assert.notEqual(older.status, 'red');
  // sugars 20 is amber for a child (cared about), but not red
  assert.equal(older.status, 'amber');
});

test('children: high-caffeine drinks are red (guarana or 80 mg+ per serving)', () => {
  const guarana = evaluateFood(product({ ingredients: 'water, guarana extract', allergenPanel: null }), profile({ ageBand: '11_17' }));
  assert.equal(guarana.status, 'red');
  assert.equal(guarana.code, 'child_caffeine');

  const high = evaluateFood(
    product({ ingredients: 'water', allergenPanel: null, nutrients: { sugars: 1 }, caffeinePerServingMg: 80 }),
    profile({ ageBand: '11_17' }),
  );
  assert.equal(high.status, 'red');
  assert.equal(high.code, 'child_caffeine');

  const low = evaluateFood(
    product({ ingredients: 'water', allergenPanel: null, nutrients: { sugars: 1 }, caffeinePerServingMg: 40 }),
    profile({ ageBand: '11_17' }),
  );
  assert.equal(low.status, 'amber');
  assert.equal(low.code, 'child_caffeine');
});

// --- Step 3: additives ------------------------------------------------------

test('sulphites E220-E228 are red for asthma, not for others', () => {
  const p = product({ ingredients: 'water, E220, sugar', allergenPanel: null });
  const asthmatic = evaluateFood(p, profile({ conditions: ['asthma'] }));
  assert.equal(asthmatic.status, 'red');
  assert.equal(asthmatic.code, 'additive_sulphite');
  assert.notEqual(evaluateFood(p, profile()).status, 'red');
  assert.equal(evaluateFood(product({ ingredients: 'sodium metabisulphite' }), profile({ conditions: ['asthma'] })).status, 'red');
});

test('phosphates E338-E343 and E450-E452 are red for kidney conditions', () => {
  const kidney = profile({ conditions: ['kidney'] });
  for (const e of ['E338', 'E343', 'E450', 'E452']) {
    const v = evaluateFood(product({ ingredients: `water, ${e}`, allergenPanel: null }), kidney);
    assert.equal(v.status, 'red', e);
    assert.equal(v.code, 'additive_phosphate');
  }
  assert.notEqual(evaluateFood(product({ ingredients: 'water, E338' }), profile()).status, 'red');
});

test('watchlist additives are amber', () => {
  for (const e of [171, 250, 251, 211, 320, 321, 102, 104, 110, 122, 124, 129]) {
    const v = evaluateFood(product({ ingredients: `water, E${e}`, allergenPanel: null }), profile());
    assert.equal(v.status, 'amber', `E${e}`);
    assert.equal(v.code, 'additive_watchlist');
  }
});

test('findAdditives reads E numbers and names', () => {
  const found = findAdditives('Sugar, E211, titanium dioxide, sodium benzoate, E-330');
  assert.ok(found.has(211));
  assert.ok(found.has(171));
  assert.ok(found.has(330));
});

// --- Step 4: amber ----------------------------------------------------------

test('two or more non-cared step-4 findings make amber; a single one stays green', () => {
  // Two non-cared markers: maltodextrin + hydrogenated fat
  const two = evaluateFood(product({ nutrients: { salt: 0.1 }, ingredients: 'water, maltodextrin, hydrogenated vegetable oil', allergenPanel: null }), profile());
  assert.equal(two.status, 'amber');

  // One non-cared marker alone -> green
  const one = evaluateFood(product({ nutrients: { salt: 0.1 }, ingredients: 'water, maltodextrin', allergenPanel: null }), profile());
  assert.equal(one.status, 'green');
});

test('one cared-about step-4 finding is amber (amber nutrient for its condition)', () => {
  const v = evaluateFood(product({ nutrients: { sugars: 3 }, ingredients: 'water', allergenPanel: null }), DAD);
  assert.equal(v.status, 'amber');
  assert.equal(v.code, 'nutrient_amber');
});

test('may contain allergen is amber and sets the allergen warning', () => {
  const v = evaluateFood(
    product({ ingredients: 'water', allergenPanel: null, mayContain: 'May contain traces of milk and egg' }),
    profile({ allergies: ['milk'] }),
  );
  assert.equal(v.status, 'amber');
  assert.equal(v.code, 'may_contain');
  assert.equal(v.allergenWarning, 'May contain milk');
});

test('suspected trigger is amber, confirmed trigger is red (step 1)', () => {
  const v = evaluateFood(product({ ingredients: 'water, milk', allergenPanel: null }), SON);
  assert.equal(v.status, 'amber');
  assert.equal(v.code, 'trigger_suspected');
});

test('diabetes: sugar, syrup, glucose, fructose, dextrose or honey in the first three ingredients', () => {
  const v = evaluateFood(product({ ingredients: 'water, sugar, salt', allergenPanel: null }), DAD);
  assert.equal(v.status, 'amber');
  assert.equal(v.code, 'diabetes_sugar_first3');
  const v2 = evaluateFood(product({ ingredients: 'oats, glucose syrup, water', allergenPanel: null }), DAD);
  assert.equal(v2.code, 'diabetes_sugar_first3');
  const far = evaluateFood(product({ ingredients: 'water, oats, flour, sugar', allergenPanel: null }), DAD);
  assert.notEqual(far.code, 'diabetes_sugar_first3');
});

test('weight goal: more than 400 kcal per 100 is amber', () => {
  const p = profile({ goal: 'weight' });
  const high = evaluateFood(product({ nutrients: { energyKcal: 450, salt: 0.1 }, ingredients: 'water', allergenPanel: null }), p);
  assert.equal(high.status, 'amber');
  assert.equal(high.code, 'goal_weight');
  assert.equal(evaluateFood(product({ nutrients: { energyKcal: 400, salt: 0.1 }, ingredients: 'water', allergenPanel: null }), p).status, 'green');
});

test('muscle goal: less than 10 g protein per 100 is amber', () => {
  const p = profile({ goal: 'muscle' });
  const low = evaluateFood(product({ nutrients: { protein: 6, salt: 0.1 }, ingredients: 'water', allergenPanel: null }), p);
  assert.equal(low.status, 'amber');
  assert.equal(low.code, 'goal_muscle');
  assert.equal(evaluateFood(product({ nutrients: { protein: 10, salt: 0.1 }, ingredients: 'water', allergenPanel: null }), p).status, 'green');
});

test('children: any caffeine is amber', () => {
  const v = evaluateFood(
    product({ ingredients: 'water, caffeine', allergenPanel: null }),
    profile({ ageBand: '7_10' }),
  );
  assert.equal(v.status, 'amber');
  assert.equal(v.code, 'child_caffeine');
});

test('ultra-processed markers are not cared about, so one alone stays green', () => {
  const one = evaluateFood(product({ ingredients: 'water, maltodextrin', allergenPanel: null }), profile());
  assert.equal(one.status, 'green');
  const two = evaluateFood(product({ ingredients: 'water, maltodextrin, hydrogenated vegetable oil', allergenPanel: null }), profile());
  assert.equal(two.status, 'amber');
  assert.equal(two.code, 'ultra_processed');
  const sweetener = evaluateFood(product({ ingredients: 'water, E951', allergenPanel: null }), profile());
  assert.equal(sweetener.status, 'green');
});

// --- Step 5 & safety guards -------------------------------------------------

test('green when nothing is found and the allergen panel is verified', () => {
  const v = evaluateFood(product(), profile());
  assert.equal(v.status, 'green');
});

test('no nutrient values and nothing red gives no data', () => {
  const v = evaluateFood(product({ nutrients: {}, ingredients: 'water', allergenPanel: null }), profile());
  assert.equal(v.status, 'no_data');
  assert.equal(v.reason, 'Photograph the panel for a verdict');
});

test('no nutrient values with a red allergen still shows red', () => {
  const v = evaluateFood(product({ nutrients: {}, ingredients: 'milk', allergenPanel: null }), profile({ allergies: ['milk'] }));
  assert.equal(v.status, 'red');
});

test('unverified allergen panel never shows green: cant verify and swaps blocked', () => {
  const v = evaluateFood(product({ allergenPanelVerified: false }), profile());
  assert.equal(v.status, 'cant_verify');
  assert.equal(v.reason, "Can't verify allergens, check the label");
  assert.equal(v.swapsBlocked, true);
});

test('unverified allergen panel still shows red and amber', () => {
  const red = evaluateFood(product({ allergenPanelVerified: false, ingredients: 'milk' }), profile({ allergies: ['milk'] }));
  assert.equal(red.status, 'red');
  const amber = evaluateFood(product({ allergenPanelVerified: false, nutrients: { sugars: 3 } }), DAD);
  assert.equal(amber.status, 'amber');
});

test('eczema alone never makes a food red', () => {
  const v = evaluateFood(product({ ingredients: 'water, sugar, flour', allergenPanel: 'Contains: wheat' }), profile({ conditions: ['eczema'] }));
  assert.notEqual(v.status, 'red');
  assert.equal(v.status, 'green');
});

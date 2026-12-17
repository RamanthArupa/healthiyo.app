import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProfileData, type ProfileData } from './profile';
import { evaluateCosmetic } from './cosmeticsVerdict';

function profile(patch: Partial<ProfileData> = {}): ProfileData {
  return { ...emptyProfileData('adult'), ...patch };
}

const ECZEMA = profile({ conditions: ['eczema'] });

test('no ingredient list gives cant verify and blocks swaps', () => {
  const v = evaluateCosmetic(null, profile());
  assert.equal(v.status, 'cant_verify');
  assert.equal(v.reason, "Can't verify, check the label");
  assert.equal(v.swapsBlocked, true);
  assert.equal(evaluateCosmetic('   ', ECZEMA).status, 'cant_verify');
});

test('INCI allergen names are red for the matching allergy', () => {
  const cases: [ProfileData['allergies'][number], string][] = [
    ['peanut', 'Aqua, Arachis Hypogaea Oil, Glycerin'],
    ['tree_nuts', 'Aqua, Prunus Amygdalus Dulcis Oil'],
    ['gluten', 'Aqua, Triticum Vulgare Germ Oil'],
    ['soy', 'Aqua, Glycine Soja Oil'],
    ['sesame', 'Aqua, Sesamum Indicum Seed Oil'],
    ['milk', 'Aqua, Lactis Proteinum'],
    ['milk', 'Aqua, Casein, Glycerin'],
  ];
  for (const [allergy, ing] of cases) {
    const v = evaluateCosmetic(ing, profile({ allergies: [allergy] }));
    assert.equal(v.status, 'red', `${allergy}: ${ing}`);
    assert.equal(v.code, 'allergen');
  }
});

test('confirmed trigger is red, suspected trigger is amber for eczema', () => {
  const confirmed = evaluateCosmetic('Aqua, Fragrance', profile({ conditions: ['eczema'], triggerFoods: [{ food: 'fragrance', status: 'confirmed' }] }));
  assert.equal(confirmed.status, 'red');
  assert.equal(confirmed.code, 'trigger_confirmed');

  const suspected = evaluateCosmetic('Aqua, Fragrance', profile({ conditions: ['eczema'], triggerFoods: [{ food: 'fragrance', status: 'suspected' }] }));
  assert.equal(suspected.status, 'amber');
});

test('MI/MCI is red for eczema profiles, note only otherwise', () => {
  const ing = 'Aqua, Methylisothiazolinone, Glycerin';
  const eczema = evaluateCosmetic(ing, ECZEMA);
  assert.equal(eczema.status, 'red');
  assert.equal(eczema.code, 'eczema_mi_mci');

  const plain = evaluateCosmetic(ing, profile());
  assert.equal(plain.status, 'green');
  assert.match(plain.notes[0], /MI\/MCI/);

  assert.equal(evaluateCosmetic('Aqua, Methylchloroisothiazolinone', ECZEMA).status, 'red');
  assert.equal(evaluateCosmetic('Aqua, Kathon', ECZEMA).status, 'red');
});

test('fragrance, formaldehyde releasers and lanolin are amber for eczema profiles', () => {
  for (const ing of [
    'Aqua, Parfum',
    'Aqua, Linalool',
    'Aqua, Limonene',
    'Aqua, Geraniol',
    'Aqua, Citral',
    'Aqua, Eugenol',
    'Aqua, DMDM Hydantoin',
    'Aqua, Quaternium-15',
    'Aqua, Diazolidinyl Urea',
    'Aqua, Imidazolidinyl Urea',
    'Aqua, Bronopol',
    'Aqua, Lanolin',
  ]) {
    const v = evaluateCosmetic(ing, ECZEMA);
    assert.equal(v.status, 'amber', ing);
  }
});

test('fragrance-free and unscented are ignored', () => {
  const v = evaluateCosmetic('Aqua, fragrance-free formula, unscented, Glycerin', ECZEMA);
  assert.equal(v.status, 'green');
});

test('for profiles without eczema fragrance and MI/MCI are shown only as notes', () => {
  const v = evaluateCosmetic('Aqua, Parfum, Linalool, Methylisothiazolinone, Lanolin', profile());
  assert.equal(v.status, 'green');
  assert.equal(v.notes.length, 3);
});

test('green otherwise', () => {
  const v = evaluateCosmetic('Aqua, Glycerin, Aloe Barbadensis Leaf Juice', ECZEMA);
  assert.equal(v.status, 'green');
  assert.deepEqual(v.notes, []);
});

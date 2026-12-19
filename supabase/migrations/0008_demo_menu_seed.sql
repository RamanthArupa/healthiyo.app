-- Synthetic demo menu for the Healthiyo demo. Every row is sample data.
-- Idempotent: fixed ids + ON CONFLICT DO NOTHING.
-- The published version-1 snapshot is written by the server at start-up
-- (server/menuProviders.ts ensureDemoMenuSnapshot) from these rows.

insert into public.providers (id, slug, name, kind, country, city, cuisines, website, verified, is_demo)
values (
  '00000000-0000-4000-8000-00000000a001',
  'demo-kitchen-dubai',
  'Demo Kitchen Dubai (sample data)',
  'restaurant',
  'AE',
  'Dubai',
  array['middle eastern'],
  null,
  false,
  true
)
on conflict (id) do nothing;

insert into public.provider_locations (id, provider_id, name, city, country, timezone, shared_fryer, nuts_in_kitchen, sesame_in_kitchen, gluten_free_area, kitchen_note)
values (
  '00000000-0000-4000-8000-00000000a002',
  '00000000-0000-4000-8000-00000000a001',
  'Demo Kitchen, JLT (sample)',
  'Dubai',
  'AE',
  'Asia/Dubai',
  true,
  true,
  false,
  false,
  'Sample data for the Healthiyo demo. Nuts and sesame are used in this kitchen.'
)
on conflict (id) do nothing;

-- Global ingredient catalog used by the demo dishes (provider_id null = global).
insert into public.ingredient_catalog (id, provider_id, name, contains, diet_flags, source) values
  ('00000000-0000-4000-8000-00000000c001', null, 'Tahini', array['sesame'], array['vegan','vegetarian','halal','jain_ok'], 'manual'),
  ('00000000-0000-4000-8000-00000000c002', null, 'Wheat flour', array['gluten'], array['vegan','vegetarian'], 'manual'),
  ('00000000-0000-4000-8000-00000000c003', null, 'Pita bread', array['gluten'], array['vegan','vegetarian'], 'manual'),
  ('00000000-0000-4000-8000-00000000c004', null, 'Breadcrumbs', array['gluten'], array['vegan','vegetarian'], 'manual'),
  ('00000000-0000-4000-8000-00000000c005', null, 'Ghee', array['milk'], array['vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c006', null, 'Butter', array['milk'], array['vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c007', null, 'Yoghurt', array['milk'], array['vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c008', null, 'Cream', array['milk'], array['vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c009', null, 'Paneer', array['milk'], array['vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c010', null, 'Milk', array['milk'], array['vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c011', null, 'Mayonnaise', array['egg'], array['vegetarian'], 'manual'),
  ('00000000-0000-4000-8000-00000000c012', null, 'Egg', array['egg'], array['vegetarian'], 'manual'),
  ('00000000-0000-4000-8000-00000000c013', null, 'Prawns', array['shellfish'], array[]::text[], 'manual'),
  ('00000000-0000-4000-8000-00000000c014', null, 'Hammour fish', array['fish'], array[]::text[], 'manual'),
  ('00000000-0000-4000-8000-00000000c015', null, 'Squid', array['molluscs'], array[]::text[], 'manual'),
  ('00000000-0000-4000-8000-00000000c016', null, 'Cashew', array['tree_nuts'], array['vegan','vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c017', null, 'Pistachio', array['tree_nuts'], array['vegan','vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c018', null, 'Almond', array['tree_nuts'], array['vegan','vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c019', null, 'Peanut sauce', array['peanut','soy'], array[]::text[], 'manual'),
  ('00000000-0000-4000-8000-00000000c020', null, 'Soy sauce', array['soy','gluten'], array['vegan','vegetarian'], 'manual'),
  ('00000000-0000-4000-8000-00000000c021', null, 'Mustard oil', array['mustard'], array['vegan','vegetarian'], 'manual'),
  ('00000000-0000-4000-8000-00000000c022', null, 'Celery', array['celery'], array['vegan','vegetarian','halal','jain_ok'], 'manual'),
  ('00000000-0000-4000-8000-00000000c023', null, 'Dried apricot', array['sulphites'], array['vegan','vegetarian','halal'], 'manual'),
  ('00000000-0000-4000-8000-00000000c024', null, 'Cashew garnish', array['tree_nuts'], array['vegan','vegetarian','halal'], 'manual')
on conflict (id) do nothing;

insert into public.provider_dishes
  (id, provider_id, sku, name, course, serving_g, kcal_per_serving, uses_shared_fryer, diet_tags, ingredients_text, declared_contains, declared_may_contain, computed_contains, allergen_mismatch)
values
  ('00000000-0000-4000-8000-00000000d001', '00000000-0000-4000-8000-00000000a001', 'DK-001', 'Hummus with tahini', 'starter', 120, 180, false, array['vegan','vegetarian','halal'], 'Chickpeas, tahini (sesame), lemon juice, garlic, olive oil, salt.', array['sesame'], array[]::text[], array['sesame'], false),
  ('00000000-0000-4000-8000-00000000d002', '00000000-0000-4000-8000-00000000a001', 'DK-002', 'Fattoush salad', 'starter', 150, 140, false, array['vegan','vegetarian'], 'Lettuce, tomato, cucumber, radish, pita bread (gluten), sumac, olive oil, lemon juice.', array['gluten'], array[]::text[], array['gluten'], false),
  ('00000000-0000-4000-8000-00000000d003', '00000000-0000-4000-8000-00000000a001', 'DK-003', 'Falafel', 'starter', 140, 260, true, array['vegan','vegetarian','halal'], 'Chickpeas, breadcrumbs (gluten), herbs, spices, oil.', array[]::text[], array[]::text[], array['gluten'], true),
  ('00000000-0000-4000-8000-00000000d004', '00000000-0000-4000-8000-00000000a001', 'DK-004', 'Lentil soup', 'starter', 250, 160, false, array['vegan','vegetarian','halal'], 'Red lentils, onion, carrot, celery, cumin, vegetable stock, olive oil.', array['celery'], array[]::text[], array['celery'], false),
  ('00000000-0000-4000-8000-00000000d005', '00000000-0000-4000-8000-00000000a001', 'DK-005', 'Fried calamari', 'starter', 120, 290, true, array[]::text[], 'Squid (molluscs), wheat flour coating (gluten), lemon, salt.', array['molluscs','gluten'], array[]::text[], array['molluscs','gluten'], false),
  ('00000000-0000-4000-8000-00000000d006', '00000000-0000-4000-8000-00000000a001', 'DK-006', 'Chicken shawarma wrap', 'main', 320, 620, false, array['halal'], 'Chicken, pita bread (gluten), garlic mayo (egg), yoghurt marinade (milk), pickles, lettuce.', array['gluten','egg','milk'], array[]::text[], array['gluten','egg','milk'], false),
  ('00000000-0000-4000-8000-00000000d007', '00000000-0000-4000-8000-00000000a001', 'DK-007', 'Prawn biryani', 'main', 400, 680, false, array['halal'], 'Basmati rice, prawns (shellfish), ghee (milk), spices, cashew garnish (tree nuts).', array['shellfish','milk','tree_nuts'], array[]::text[], array['shellfish','milk','tree_nuts'], false),
  ('00000000-0000-4000-8000-00000000d008', '00000000-0000-4000-8000-00000000a001', 'DK-008', 'Grilled hammour with lemon butter', 'main', 300, 420, false, array[]::text[], 'Hammour fillet (fish), butter (milk), lemon, parsley, salt.', array['fish','milk'], array[]::text[], array['fish','milk'], false),
  ('00000000-0000-4000-8000-00000000d009', '00000000-0000-4000-8000-00000000a001', 'DK-009', 'Paneer tikka', 'main', 250, 460, false, array['vegetarian'], 'Paneer (milk), yoghurt (milk), mustard oil (mustard), spices.', array['milk','mustard'], array[]::text[], array['milk','mustard'], false),
  ('00000000-0000-4000-8000-00000000d010', '00000000-0000-4000-8000-00000000a001', 'DK-010', 'Chicken satay skewers', 'main', 220, 380, false, array['halal'], 'Chicken, peanut sauce (peanut, soy), sugar, lime.', array['peanut','soy'], array[]::text[], array['peanut','soy'], false),
  ('00000000-0000-4000-8000-00000000d011', '00000000-0000-4000-8000-00000000a001', 'DK-011', 'Umm Ali', 'dessert', 180, 430, false, array['vegetarian'], 'Milk, cream, wheat flour pastry (gluten), pistachio (tree nuts), almond (tree nuts), sugar.', array['milk','gluten','tree_nuts'], array['egg'], array['milk','gluten','tree_nuts'], false),
  ('00000000-0000-4000-8000-00000000d012', '00000000-0000-4000-8000-00000000a001', 'DK-012', 'Fresh fruit bowl', 'dessert', 200, 110, false, array['vegan','vegetarian','halal'], 'Watermelon, pineapple, grapes, mint.', array[]::text[], array[]::text[], array[]::text[], false),
  ('00000000-0000-4000-8000-00000000d013', '00000000-0000-4000-8000-00000000a001', 'DK-013', 'Apricot cooler', 'drink', 300, 120, false, array['vegan','vegetarian','halal'], 'Water, dried apricot (sulphites), sugar, lemon juice.', array['sulphites'], array[]::text[], array['sulphites'], false),
  ('00000000-0000-4000-8000-00000000d014', '00000000-0000-4000-8000-00000000a001', 'DK-014', 'Mango lassi', 'drink', 300, 240, false, array['vegetarian','halal'], 'Mango, yoghurt (milk), milk, sugar, cardamom.', array['milk'], array[]::text[], array['milk'], false)
on conflict (id) do nothing;

insert into public.dish_components (id, dish_id, position, ingredient_id, removable_on_request) values
  ('00000000-0000-4000-8000-00000000e001', '00000000-0000-4000-8000-00000000d001', 1, '00000000-0000-4000-8000-00000000c001', false),
  ('00000000-0000-4000-8000-00000000e002', '00000000-0000-4000-8000-00000000d002', 1, '00000000-0000-4000-8000-00000000c003', false),
  ('00000000-0000-4000-8000-00000000e003', '00000000-0000-4000-8000-00000000d003', 1, '00000000-0000-4000-8000-00000000c004', false),
  ('00000000-0000-4000-8000-00000000e004', '00000000-0000-4000-8000-00000000d004', 1, '00000000-0000-4000-8000-00000000c022', false),
  ('00000000-0000-4000-8000-00000000e005', '00000000-0000-4000-8000-00000000d005', 1, '00000000-0000-4000-8000-00000000c015', false),
  ('00000000-0000-4000-8000-00000000e006', '00000000-0000-4000-8000-00000000d005', 2, '00000000-0000-4000-8000-00000000c002', false),
  ('00000000-0000-4000-8000-00000000e007', '00000000-0000-4000-8000-00000000d006', 1, '00000000-0000-4000-8000-00000000c003', false),
  ('00000000-0000-4000-8000-00000000e008', '00000000-0000-4000-8000-00000000d006', 2, '00000000-0000-4000-8000-00000000c011', false),
  ('00000000-0000-4000-8000-00000000e009', '00000000-0000-4000-8000-00000000d006', 3, '00000000-0000-4000-8000-00000000c007', false),
  ('00000000-0000-4000-8000-00000000e010', '00000000-0000-4000-8000-00000000d007', 1, '00000000-0000-4000-8000-00000000c013', false),
  ('00000000-0000-4000-8000-00000000e011', '00000000-0000-4000-8000-00000000d007', 2, '00000000-0000-4000-8000-00000000c005', false),
  ('00000000-0000-4000-8000-00000000e012', '00000000-0000-4000-8000-00000000d007', 3, '00000000-0000-4000-8000-00000000c024', true),
  ('00000000-0000-4000-8000-00000000e013', '00000000-0000-4000-8000-00000000d008', 1, '00000000-0000-4000-8000-00000000c014', false),
  ('00000000-0000-4000-8000-00000000e014', '00000000-0000-4000-8000-00000000d008', 2, '00000000-0000-4000-8000-00000000c006', false),
  ('00000000-0000-4000-8000-00000000e015', '00000000-0000-4000-8000-00000000d009', 1, '00000000-0000-4000-8000-00000000c009', false),
  ('00000000-0000-4000-8000-00000000e016', '00000000-0000-4000-8000-00000000d009', 2, '00000000-0000-4000-8000-00000000c007', false),
  ('00000000-0000-4000-8000-00000000e017', '00000000-0000-4000-8000-00000000d009', 3, '00000000-0000-4000-8000-00000000c021', false),
  ('00000000-0000-4000-8000-00000000e018', '00000000-0000-4000-8000-00000000d010', 1, '00000000-0000-4000-8000-00000000c019', false),
  ('00000000-0000-4000-8000-00000000e019', '00000000-0000-4000-8000-00000000d011', 1, '00000000-0000-4000-8000-00000000c010', false),
  ('00000000-0000-4000-8000-00000000e020', '00000000-0000-4000-8000-00000000d011', 2, '00000000-0000-4000-8000-00000000c008', false),
  ('00000000-0000-4000-8000-00000000e021', '00000000-0000-4000-8000-00000000d011', 3, '00000000-0000-4000-8000-00000000c002', false),
  ('00000000-0000-4000-8000-00000000e022', '00000000-0000-4000-8000-00000000d011', 4, '00000000-0000-4000-8000-00000000c017', false),
  ('00000000-0000-4000-8000-00000000e023', '00000000-0000-4000-8000-00000000d011', 5, '00000000-0000-4000-8000-00000000c018', false),
  ('00000000-0000-4000-8000-00000000e024', '00000000-0000-4000-8000-00000000d013', 1, '00000000-0000-4000-8000-00000000c023', false),
  ('00000000-0000-4000-8000-00000000e025', '00000000-0000-4000-8000-00000000d014', 1, '00000000-0000-4000-8000-00000000c007', false),
  ('00000000-0000-4000-8000-00000000e026', '00000000-0000-4000-8000-00000000d014', 2, '00000000-0000-4000-8000-00000000c010', false)
on conflict (id) do nothing;

-- The demo menu: standing, published, never expires, free to unlock (demo provider).
insert into public.event_menus
  (id, owner_id, provider_id, location_id, slug, title, event_date, venue_note, kitchen_note, attested, published_at, kind, status, language, valid_from, valid_to, current_version)
values (
  '00000000-0000-4000-8000-00000000f001',
  null,
  '00000000-0000-4000-8000-00000000a001',
  '00000000-0000-4000-8000-00000000a002',
  'demomenu01',
  'Demo Kitchen sample menu',
  null,
  '',
  'Sample data for the Healthiyo demo. Nuts and sesame are used in this kitchen.',
  true,
  now(),
  'standing',
  'published',
  'en',
  null,
  null,
  1
)
on conflict (id) do nothing;

insert into public.menu_dishes
  (id, menu_id, position, provider_dish_id, name, ingredients, contains, may_contain, section, description, diet_tags, serving_g, kcal_per_serving)
values
  ('00000000-0000-4000-8000-00000000f101', '00000000-0000-4000-8000-00000000f001', 1, '00000000-0000-4000-8000-00000000d001', 'Hummus with tahini', 'Chickpeas, tahini (sesame), lemon juice, garlic, olive oil, salt.', array['sesame'], array[]::text[], 'Starters', 'Creamy chickpea dip with tahini.', array['vegan','vegetarian','halal'], 120, 180),
  ('00000000-0000-4000-8000-00000000f102', '00000000-0000-4000-8000-00000000f001', 2, '00000000-0000-4000-8000-00000000d002', 'Fattoush salad', 'Lettuce, tomato, cucumber, radish, pita bread (gluten), sumac, olive oil, lemon juice.', array['gluten'], array[]::text[], 'Starters', 'Crisp salad with toasted pita.', array['vegan','vegetarian'], 150, 140),
  ('00000000-0000-4000-8000-00000000f103', '00000000-0000-4000-8000-00000000f001', 3, '00000000-0000-4000-8000-00000000d003', 'Falafel', 'Chickpeas, breadcrumbs (gluten), herbs, spices, oil.', array[]::text[], array[]::text[], 'Starters', 'Fried chickpea patties.', array['vegan','vegetarian','halal'], 140, 260),
  ('00000000-0000-4000-8000-00000000f104', '00000000-0000-4000-8000-00000000f001', 4, '00000000-0000-4000-8000-00000000d004', 'Lentil soup', 'Red lentils, onion, carrot, celery, cumin, vegetable stock, olive oil.', array['celery'], array[]::text[], 'Starters', 'Warm red lentil soup.', array['vegan','vegetarian','halal'], 250, 160),
  ('00000000-0000-4000-8000-00000000f105', '00000000-0000-4000-8000-00000000f001', 5, '00000000-0000-4000-8000-00000000d005', 'Fried calamari', 'Squid (molluscs), wheat flour coating (gluten), lemon, salt.', array['molluscs','gluten'], array[]::text[], 'Starters', 'Lightly floured fried squid.', array[]::text[], 120, 290),
  ('00000000-0000-4000-8000-00000000f106', '00000000-0000-4000-8000-00000000f001', 6, '00000000-0000-4000-8000-00000000d006', 'Chicken shawarma wrap', 'Chicken, pita bread (gluten), garlic mayo (egg), yoghurt marinade (milk), pickles, lettuce.', array['gluten','egg','milk'], array[]::text[], 'Mains', 'Shawarma chicken in warm pita.', array['halal'], 320, 620),
  ('00000000-0000-4000-8000-00000000f107', '00000000-0000-4000-8000-00000000f001', 7, '00000000-0000-4000-8000-00000000d007', 'Prawn biryani', 'Basmati rice, prawns (shellfish), ghee (milk), spices, cashew garnish (tree nuts).', array['shellfish','milk','tree_nuts'], array[]::text[], 'Mains', 'Spiced rice with prawns.', array['halal'], 400, 680),
  ('00000000-0000-4000-8000-00000000f108', '00000000-0000-4000-8000-00000000f001', 8, '00000000-0000-4000-8000-00000000d008', 'Grilled hammour with lemon butter', 'Hammour fillet (fish), butter (milk), lemon, parsley, salt.', array['fish','milk'], array[]::text[], 'Mains', 'Grilled local fish with lemon butter.', array[]::text[], 300, 420),
  ('00000000-0000-4000-8000-00000000f109', '00000000-0000-4000-8000-00000000f001', 9, '00000000-0000-4000-8000-00000000d009', 'Paneer tikka', 'Paneer (milk), yoghurt (milk), mustard oil (mustard), spices.', array['milk','mustard'], array[]::text[], 'Mains', 'Grilled spiced paneer.', array['vegetarian'], 250, 460),
  ('00000000-0000-4000-8000-00000000f110', '00000000-0000-4000-8000-00000000f001', 10, '00000000-0000-4000-8000-00000000d010', 'Chicken satay skewers', 'Chicken, peanut sauce (peanut, soy), sugar, lime.', array['peanut','soy'], array[]::text[], 'Mains', 'Grilled chicken skewers with peanut sauce.', array['halal'], 220, 380),
  ('00000000-0000-4000-8000-00000000f111', '00000000-0000-4000-8000-00000000f001', 11, '00000000-0000-4000-8000-00000000d011', 'Umm Ali', 'Milk, cream, wheat flour pastry (gluten), pistachio (tree nuts), almond (tree nuts), sugar.', array['milk','gluten','tree_nuts'], array['egg'], 'Desserts', 'Warm milk and pastry pudding with nuts.', array['vegetarian'], 180, 430),
  ('00000000-0000-4000-8000-00000000f112', '00000000-0000-4000-8000-00000000f001', 12, '00000000-0000-4000-8000-00000000d012', 'Fresh fruit bowl', 'Watermelon, pineapple, grapes, mint.', array[]::text[], array[]::text[], 'Desserts', 'Seasonal cut fruit.', array['vegan','vegetarian','halal'], 200, 110),
  ('00000000-0000-4000-8000-00000000f113', '00000000-0000-4000-8000-00000000f001', 13, '00000000-0000-4000-8000-00000000d013', 'Apricot cooler', 'Water, dried apricot (sulphites), sugar, lemon juice.', array['sulphites'], array[]::text[], 'Drinks', 'Chilled apricot drink.', array['vegan','vegetarian','halal'], 300, 120),
  ('00000000-0000-4000-8000-00000000f114', '00000000-0000-4000-8000-00000000f001', 14, '00000000-0000-4000-8000-00000000d014', 'Mango lassi', 'Mango, yoghurt (milk), milk, sugar, cardamom.', array['milk'], array[]::text[], 'Drinks', 'Mango yoghurt drink.', array['vegetarian','halal'], 300, 240)
on conflict (id) do nothing;

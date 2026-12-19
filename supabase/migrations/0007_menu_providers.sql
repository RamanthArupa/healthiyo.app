-- Menu providers (future B2B): provider accounts, locations, ingredient
-- catalog, dish library, versioned menu snapshots, daily counts, and the
-- 14-allergen list on menu dishes. Personal event menus keep their owner-only
-- policies. No anon policies anywhere: public reads go through the server.

-- ---------------------------------------------------------------------------
-- providers + members
-- ---------------------------------------------------------------------------

create table public.providers (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('restaurant','caterer','hotel','event_venue','school','airline','cloud_kitchen','other')),
  country char(2),
  city text,
  cuisines text[] not null default '{}',
  website text,
  verified boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger providers_touch_updated_at
  before update on public.providers
  for each row execute function public.touch_updated_at();

create table public.provider_members (
  provider_id uuid not null references public.providers (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner','editor','viewer')),
  primary key (provider_id, user_id)
);

create or replace function public.is_provider_member(p_provider uuid, p_min_role text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.provider_members m
    where m.provider_id = p_provider
      and m.user_id = auth.uid()
      and case m.role when 'owner' then 3 when 'editor' then 2 when 'viewer' then 1 else 0 end
          >= case p_min_role when 'owner' then 3 when 'editor' then 2 when 'viewer' then 1 else 4 end
  );
$$;

revoke all on function public.is_provider_member(uuid, text) from public, anon;
grant execute on function public.is_provider_member(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- locations
-- ---------------------------------------------------------------------------

create table public.provider_locations (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  address_line text,
  city text,
  country char(2),
  lat numeric,
  lng numeric,
  timezone text,
  shared_fryer boolean not null default false,
  nuts_in_kitchen boolean not null default false,
  sesame_in_kitchen boolean not null default false,
  gluten_free_area boolean not null default false,
  kitchen_note text check (kitchen_note is null or char_length(kitchen_note) <= 300)
);

create index provider_locations_provider_idx on public.provider_locations (provider_id);

-- ---------------------------------------------------------------------------
-- ingredient catalog (provider_id null = global)
-- ---------------------------------------------------------------------------

create table public.ingredient_catalog (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid null references public.providers (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  synonyms text[] not null default '{}',
  contains text[] not null default '{}',
  may_contain text[] not null default '{}',
  diet_flags text[] not null default '{}'
    check (diet_flags <@ array['vegan','vegetarian','halal','jain_ok','contains_alcohol','contains_pork','contains_gelatine']::text[]),
  e_numbers text[] not null default '{}',
  source text not null default 'manual' check (source in ('manual','supplier_spec','open_food_facts')),
  source_ref text,
  spec_reviewed_at date
);

create unique index ingredient_catalog_provider_name on public.ingredient_catalog (provider_id, lower(name));

-- ---------------------------------------------------------------------------
-- provider dish library + components
-- ---------------------------------------------------------------------------

create table public.provider_dishes (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id) on delete cascade,
  sku text,
  name text not null check (char_length(name) between 1 and 80),
  description text,
  course text check (course is null or course in ('starter','main','side','dessert','drink','bread','other')),
  cuisine text,
  serving_g int,
  kcal_per_serving int,
  price_minor int,
  currency char(3),
  spice_level smallint check (spice_level is null or spice_level between 0 and 3),
  cooking_methods text[] not null default '{}',
  uses_shared_fryer boolean not null default false,
  diet_tags text[] not null default '{}',
  ingredients_text text,
  declared_contains text[] not null default '{}',
  declared_may_contain text[] not null default '{}',
  computed_contains text[] not null default '{}',
  allergen_mismatch boolean not null default false,
  reviewed_by uuid null,
  reviewed_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger provider_dishes_touch_updated_at
  before update on public.provider_dishes
  for each row execute function public.touch_updated_at();

create index provider_dishes_provider_idx on public.provider_dishes (provider_id);

create table public.dish_components (
  id uuid primary key default gen_random_uuid(),
  dish_id uuid not null references public.provider_dishes (id) on delete cascade,
  position int not null default 1,
  ingredient_id uuid null references public.ingredient_catalog (id) on delete set null,
  free_text text null,
  quantity_g numeric null,
  optional boolean not null default false,
  removable_on_request boolean not null default false,
  check (ingredient_id is not null or free_text is not null)
);

create index dish_components_dish_idx on public.dish_components (dish_id, position);

-- ---------------------------------------------------------------------------
-- event_menus additions (personal + provider menus)
-- ---------------------------------------------------------------------------

alter table public.event_menus add column provider_id uuid null references public.providers (id) on delete set null;
alter table public.event_menus add column location_id uuid null references public.provider_locations (id) on delete set null;
alter table public.event_menus add column kind text not null default 'event' check (kind in ('event','standing','cycle'));
alter table public.event_menus add column status text not null default 'draft' check (status in ('draft','published','archived'));
alter table public.event_menus add column language text default 'en';
alter table public.event_menus add column valid_from date null;
alter table public.event_menus add column valid_to date null;
alter table public.event_menus add column current_version int default 0;

-- Menus published before this migration keep their published state.
update public.event_menus set status = 'published' where published_at is not null;

alter table public.event_menus alter column owner_id drop not null;
alter table public.event_menus alter column event_date drop not null;

alter table public.event_menus add constraint event_menus_owner_or_provider
  check (owner_id is not null or provider_id is not null);
alter table public.event_menus add constraint event_menus_event_date_required
  check (kind <> 'event' or event_date is not null);

-- Expiry: event menus 14 days after the event; standing/cycle menus valid_to (null = never).
alter table public.event_menus drop column expires_at;
alter table public.event_menus add column expires_at date
  generated always as (case when kind = 'event' then event_date + 14 else valid_to end) stored;

-- ---------------------------------------------------------------------------
-- menu_dishes additions + 14 allergen keys
-- ---------------------------------------------------------------------------

alter table public.menu_dishes add column provider_dish_id uuid null references public.provider_dishes (id) on delete set null;
alter table public.menu_dishes add column section text;
alter table public.menu_dishes add column description text;
alter table public.menu_dishes add column diet_tags text[];
alter table public.menu_dishes add column serving_g int;
alter table public.menu_dishes add column kcal_per_serving int;
alter table public.menu_dishes add column price_minor int;
alter table public.menu_dishes add column currency char(3);
alter table public.menu_dishes add column cross_contact_note text;

alter table public.menu_dishes drop constraint menu_dishes_contains_check;
alter table public.menu_dishes add constraint menu_dishes_contains_check
  check (contains <@ array['gluten','milk','egg','peanut','tree_nuts','soy','sesame','fish','shellfish','celery','mustard','lupin','molluscs','sulphites']::text[]);

alter table public.menu_dishes drop constraint menu_dishes_may_contain_check;
alter table public.menu_dishes add constraint menu_dishes_may_contain_check
  check (may_contain <@ array['gluten','milk','egg','peanut','tree_nuts','soy','sesame','fish','shellfish','celery','mustard','lupin','molluscs','sulphites']::text[]);

-- ---------------------------------------------------------------------------
-- menu versions (snapshots) + daily counts: server-only writes, no browser policies
-- ---------------------------------------------------------------------------

create table public.menu_versions (
  menu_id uuid not null references public.event_menus (id) on delete cascade,
  version int not null,
  snapshot jsonb not null,
  content_hash text not null,
  attested_by uuid null,
  attested_at timestamptz,
  published_at timestamptz not null default now(),
  primary key (menu_id, version)
);

create table public.menu_metrics_daily (
  menu_id uuid not null references public.event_menus (id) on delete cascade,
  day date not null,
  views int not null default 0,
  unlocks int not null default 0,
  qr_scans int not null default 0,
  primary key (menu_id, day)
);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.providers enable row level security;
create policy "providers member select" on public.providers
  for select to authenticated using (public.is_provider_member(id, 'viewer'));
create policy "providers editor insert" on public.providers
  for insert to authenticated with check (public.is_provider_member(id, 'editor'));
create policy "providers editor update" on public.providers
  for update to authenticated using (public.is_provider_member(id, 'editor')) with check (public.is_provider_member(id, 'editor'));
create policy "providers editor delete" on public.providers
  for delete to authenticated using (public.is_provider_member(id, 'editor'));

alter table public.provider_members enable row level security;
create policy "provider_members member select" on public.provider_members
  for select to authenticated using (public.is_provider_member(provider_id, 'viewer'));
create policy "provider_members owner insert" on public.provider_members
  for insert to authenticated with check (public.is_provider_member(provider_id, 'owner'));
create policy "provider_members owner update" on public.provider_members
  for update to authenticated using (public.is_provider_member(provider_id, 'owner')) with check (public.is_provider_member(provider_id, 'owner'));
create policy "provider_members owner delete" on public.provider_members
  for delete to authenticated using (public.is_provider_member(provider_id, 'owner'));

alter table public.provider_locations enable row level security;
create policy "provider_locations member select" on public.provider_locations
  for select to authenticated using (public.is_provider_member(provider_id, 'viewer'));
create policy "provider_locations editor all" on public.provider_locations
  for all to authenticated using (public.is_provider_member(provider_id, 'editor')) with check (public.is_provider_member(provider_id, 'editor'));

alter table public.ingredient_catalog enable row level security;
create policy "ingredient_catalog select" on public.ingredient_catalog
  for select to authenticated using (provider_id is null or public.is_provider_member(provider_id, 'viewer'));
create policy "ingredient_catalog editor insert" on public.ingredient_catalog
  for insert to authenticated with check (provider_id is not null and public.is_provider_member(provider_id, 'editor'));
create policy "ingredient_catalog editor update" on public.ingredient_catalog
  for update to authenticated using (provider_id is not null and public.is_provider_member(provider_id, 'editor')) with check (provider_id is not null and public.is_provider_member(provider_id, 'editor'));
create policy "ingredient_catalog editor delete" on public.ingredient_catalog
  for delete to authenticated using (provider_id is not null and public.is_provider_member(provider_id, 'editor'));

alter table public.provider_dishes enable row level security;
create policy "provider_dishes member select" on public.provider_dishes
  for select to authenticated using (public.is_provider_member(provider_id, 'viewer'));
create policy "provider_dishes editor all" on public.provider_dishes
  for all to authenticated using (public.is_provider_member(provider_id, 'editor')) with check (public.is_provider_member(provider_id, 'editor'));

alter table public.dish_components enable row level security;
create policy "dish_components member select" on public.dish_components
  for select to authenticated using (
    exists (select 1 from public.provider_dishes d where d.id = dish_id and public.is_provider_member(d.provider_id, 'viewer'))
  );
create policy "dish_components editor all" on public.dish_components
  for all to authenticated using (
    exists (select 1 from public.provider_dishes d where d.id = dish_id and public.is_provider_member(d.provider_id, 'editor'))
  ) with check (
    exists (select 1 from public.provider_dishes d where d.id = dish_id and public.is_provider_member(d.provider_id, 'editor'))
  );

-- Provider menus: members read, editors and owners write. Personal menus keep
-- the existing owner-only policy.
create policy "event_menus provider select" on public.event_menus
  for select to authenticated using (provider_id is not null and public.is_provider_member(provider_id, 'viewer'));
create policy "event_menus provider insert" on public.event_menus
  for insert to authenticated with check (provider_id is not null and public.is_provider_member(provider_id, 'editor'));
create policy "event_menus provider update" on public.event_menus
  for update to authenticated using (provider_id is not null and public.is_provider_member(provider_id, 'editor'))
  with check (provider_id is not null and public.is_provider_member(provider_id, 'editor'));
create policy "event_menus provider delete" on public.event_menus
  for delete to authenticated using (provider_id is not null and public.is_provider_member(provider_id, 'editor'));

create policy "menu_dishes provider all" on public.menu_dishes
  for all to authenticated
  using (exists (select 1 from public.event_menus m where m.id = menu_id and m.provider_id is not null and public.is_provider_member(m.provider_id, 'editor')))
  with check (exists (select 1 from public.event_menus m where m.id = menu_id and m.provider_id is not null and public.is_provider_member(m.provider_id, 'editor')));

alter table public.menu_versions enable row level security;
alter table public.menu_metrics_daily enable row level security;

-- ---------------------------------------------------------------------------
-- Unlock gate: demo providers are free; every other menu is 1 credit per
-- household, once.
-- ---------------------------------------------------------------------------

create or replace function public.menu_unlock_gate(p_owner uuid, p_menu uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_balance int;
begin
  if p_owner is null or p_menu is null then
    raise exception 'owner and menu are required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 0));

  v_balance := public.credits_balance(p_owner);

  if exists (
    select 1
    from public.event_menus m
    join public.providers p on p.id = m.provider_id
    where m.id = p_menu and p.is_demo = true
  ) then
    return jsonb_build_object('status', 'demo', 'balance', v_balance);
  end if;

  if exists (
    select 1 from public.menu_unlocks
    where owner_id = p_owner and menu_id = p_menu
  ) then
    return jsonb_build_object('status', 'already_unlocked', 'balance', v_balance);
  end if;

  if v_balance >= 1 then
    insert into public.credit_ledger (owner_id, delta, reason, ref)
    values (p_owner, -1, 'menu_unlock', 'menu_unlock:' || p_menu);
    insert into public.menu_unlocks (owner_id, menu_id)
    values (p_owner, p_menu);
    return jsonb_build_object('status', 'paid', 'balance', v_balance - 1);
  end if;

  return jsonb_build_object('status', 'insufficient', 'balance', v_balance);
end;
$$;

revoke all on function public.menu_unlock_gate(uuid, uuid) from public, anon, authenticated;
grant execute on function public.menu_unlock_gate(uuid, uuid) to service_role;

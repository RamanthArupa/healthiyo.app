-- Event menus: an organiser publishes a menu once, guests check every dish.
-- Allergen keys are the fixed list in shared/profile.ts (ALLERGIES).

-- The credit ledger gains the menu_unlock reason.
alter table public.credit_ledger drop constraint credit_ledger_reason_check;
alter table public.credit_ledger add constraint credit_ledger_reason_check
  check (reason in ('signup', 'monthly', 'scan', 'purchase', 'refund', 'adjust', 'menu_unlock'));

-- ---------------------------------------------------------------------------
-- event_menus
-- ---------------------------------------------------------------------------

create table public.event_menus (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  slug text not null unique check (char_length(slug) = 10 and slug ~ '^[a-z0-9]+$'),
  title text not null check (char_length(title) between 1 and 80),
  event_date date not null,
  venue_note text not null default '' check (char_length(venue_note) <= 300),
  kitchen_note text not null default '' check (char_length(kitchen_note) <= 300),
  attested boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A menu is gone 14 days after the event.
  expires_at date generated always as (event_date + 14) stored
);

create index event_menus_owner_idx on public.event_menus (owner_id);

create trigger event_menus_touch_updated_at
  before update on public.event_menus
  for each row execute function public.touch_updated_at();

alter table public.event_menus enable row level security;

create policy "event_menus owner all" on public.event_menus
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- menu_dishes
-- ---------------------------------------------------------------------------

create table public.menu_dishes (
  id uuid primary key default gen_random_uuid(),
  menu_id uuid not null references public.event_menus (id) on delete cascade,
  position int not null check (position between 1 and 60),
  name text not null check (char_length(name) between 1 and 80),
  ingredients text not null default '' check (char_length(ingredients) <= 2000),
  contains text[] not null default '{}'::text[]
    check (contains <@ array['gluten','milk','egg','peanut','tree_nuts','soy','sesame','fish','shellfish']::text[]),
  may_contain text[] not null default '{}'::text[]
    check (may_contain <@ array['gluten','milk','egg','peanut','tree_nuts','soy','sesame','fish','shellfish']::text[]),
  created_at timestamptz not null default now()
);

create index menu_dishes_menu_idx on public.menu_dishes (menu_id, position);

alter table public.menu_dishes enable row level security;

create policy "menu_dishes owner all" on public.menu_dishes
  for all to authenticated
  using (exists (select 1 from public.event_menus m where m.id = menu_id and m.owner_id = auth.uid()))
  with check (exists (select 1 from public.event_menus m where m.id = menu_id and m.owner_id = auth.uid()));

-- ---------------------------------------------------------------------------
-- menu_unlocks: server-only writes, owner can read
-- ---------------------------------------------------------------------------

create table public.menu_unlocks (
  owner_id uuid not null references auth.users (id) on delete cascade,
  menu_id uuid not null references public.event_menus (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, menu_id)
);

alter table public.menu_unlocks enable row level security;

create policy "menu_unlocks owner select" on public.menu_unlocks
  for select to authenticated
  using (owner_id = auth.uid());

revoke insert, update, delete on public.menu_unlocks from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Unlock gate: charges 1 credit once per household per menu.
-- Returns {"status": "already_unlocked" | "paid" | "insufficient", "balance": int}.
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

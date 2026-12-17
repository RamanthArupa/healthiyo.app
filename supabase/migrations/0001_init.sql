-- Healthiyo initial schema: tables, row-level security, private photo bucket, credit functions.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 40),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index profiles_owner_idx on public.profiles (owner_id);

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

alter table public.profiles enable row level security;

create policy "profiles owner all" on public.profiles
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- scans: one row per profile per scan
-- ---------------------------------------------------------------------------

create table public.scans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  barcode text,
  source text not null check (source in ('open_food_facts', 'open_beauty_facts', 'label_photo')),
  product jsonb not null default '{}'::jsonb,
  verdict jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index scans_owner_created_idx on public.scans (owner_id, created_at desc);
create index scans_profile_idx on public.scans (profile_id);

alter table public.scans enable row level security;

create policy "scans owner select" on public.scans
  for select to authenticated
  using (owner_id = auth.uid());

create policy "scans owner insert" on public.scans
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = profile_id and p.owner_id = auth.uid()
    )
  );

create policy "scans owner delete" on public.scans
  for delete to authenticated
  using (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- reactions
-- ---------------------------------------------------------------------------

create table public.reactions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  food_name text not null check (char_length(food_name) between 1 and 80),
  source text not null check (source in ('scan', 'homemade')),
  barcode text,
  ingredients text[] not null default '{}',
  kinds text[] not null default '{}'
    check (kinds <@ array['eczema_flare', 'rash_itch', 'stomach_upset', 'swelling_breathing', 'other']::text[]),
  hours_after numeric check (hours_after is null or hours_after >= 0),
  occurred_on date not null default current_date,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now()
);

create index reactions_owner_occurred_idx on public.reactions (owner_id, occurred_on desc);
create index reactions_profile_idx on public.reactions (profile_id);

alter table public.reactions enable row level security;

create policy "reactions owner select" on public.reactions
  for select to authenticated
  using (owner_id = auth.uid());

create policy "reactions owner insert" on public.reactions
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = profile_id and p.owner_id = auth.uid()
    )
  );

create policy "reactions owner update" on public.reactions
  for update to authenticated
  using (owner_id = auth.uid())
  with check (
    owner_id = auth.uid()
    and exists (
      select 1 from public.profiles p
      where p.id = profile_id and p.owner_id = auth.uid()
    )
  );

create policy "reactions owner delete" on public.reactions
  for delete to authenticated
  using (owner_id = auth.uid());

-- ---------------------------------------------------------------------------
-- credit_ledger: server-only writes, owner can read
-- ---------------------------------------------------------------------------

create table public.credit_ledger (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  delta int not null,
  reason text not null check (reason in ('signup', 'monthly', 'scan', 'purchase', 'refund', 'adjust')),
  ref text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (owner_id, ref)
);

create index credit_ledger_owner_idx on public.credit_ledger (owner_id);

alter table public.credit_ledger enable row level security;

create policy "credit_ledger owner select" on public.credit_ledger
  for select to authenticated
  using (owner_id = auth.uid());

revoke insert, update, delete on public.credit_ledger from anon, authenticated;

-- ---------------------------------------------------------------------------
-- payment_orders: server-only writes, owner can read
-- ---------------------------------------------------------------------------

create table public.payment_orders (
  order_id text primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  pack_id text not null,
  credits int not null check (credits > 0),
  amount int not null check (amount > 0),
  currency text not null default 'USD',
  status text not null default 'created' check (status in ('created', 'paid', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index payment_orders_owner_idx on public.payment_orders (owner_id);

create trigger payment_orders_touch_updated_at
  before update on public.payment_orders
  for each row execute function public.touch_updated_at();

alter table public.payment_orders enable row level security;

create policy "payment_orders owner select" on public.payment_orders
  for select to authenticated
  using (owner_id = auth.uid());

revoke insert, update, delete on public.payment_orders from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private bucket, one folder per user id
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

create policy "photos owner all" on storage.objects
  for all to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Credit functions: callable only by the service role
-- ---------------------------------------------------------------------------

-- Grants the sign-up and monthly credits idempotently, then returns the balance.
create or replace function public.credits_balance(p_owner uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_balance int;
begin
  if p_owner is null then
    raise exception 'owner is required';
  end if;

  insert into public.credit_ledger (owner_id, delta, reason, ref)
  values (p_owner, 20, 'signup', 'signup')
  on conflict (owner_id, ref) do nothing;

  insert into public.credit_ledger (owner_id, delta, reason, ref)
  values (p_owner, 5, 'monthly', 'monthly:' || to_char(now() at time zone 'utc', 'YYYY-MM'))
  on conflict (owner_id, ref) do nothing;

  select coalesce(sum(delta), 0)::int into v_balance
  from public.credit_ledger
  where owner_id = p_owner;

  return v_balance;
end;
$$;

-- Serialises scans per user, then grants, checks "already paid", and either
-- spends 1 credit or reports insufficient funds — all in one transaction.
-- Returns {"status": "already_paid" | "paid" | "insufficient", "balance": int}.
create or replace function public.scan_gate(p_owner uuid, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_balance int;
begin
  if p_owner is null or p_ref is null or p_ref = '' then
    raise exception 'owner and ref are required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 0));

  v_balance := public.credits_balance(p_owner);

  if exists (
    select 1 from public.credit_ledger
    where owner_id = p_owner and ref = p_ref and reason = 'scan'
  ) then
    return jsonb_build_object('status', 'already_paid', 'balance', v_balance);
  end if;

  if v_balance >= 1 then
    insert into public.credit_ledger (owner_id, delta, reason, ref)
    values (p_owner, -1, 'scan', p_ref);
    return jsonb_build_object('status', 'paid', 'balance', v_balance - 1);
  end if;

  return jsonb_build_object('status', 'insufficient', 'balance', v_balance);
end;
$$;

revoke all on function public.credits_balance(uuid) from public, anon, authenticated;
revoke all on function public.scan_gate(uuid, text) from public, anon, authenticated;
grant execute on function public.credits_balance(uuid) to service_role;
grant execute on function public.scan_gate(uuid, text) to service_role;

-- App events (e.g. "notify me" interest in a future rule pack).
-- The name/source checks are the allowlist: both values are fixed lists.

create table public.events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (name in ('notify_me')),
  source text not null check (source in (
    'gut-comfort',
    'ibs-low-fodmap',
    'lunchbox-check',
    'ultra-processed-score',
    'blood-sugar',
    'heart-blood-pressure',
    'pregnancy-breastfeeding',
    'halal-vegan-jain',
    'calorie-logging'
  )),
  created_at timestamptz not null default now(),
  unique (owner_id, name, source)
);

create index events_owner_idx on public.events (owner_id);

alter table public.events enable row level security;

create policy "events owner all" on public.events
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

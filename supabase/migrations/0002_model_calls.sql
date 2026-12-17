-- Model call log for the routing panel (brief section 10.7).

create table public.model_calls (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  scan_id uuid,
  kind text not null check (kind in ('label', 'label_escalate', 'onboarding')),
  model_requested text not null,
  model_served text,
  prompt_tokens int,
  completion_tokens int,
  cost_usd numeric,
  latency_ms int not null,
  escalated boolean not null default false,
  created_at timestamptz not null default now()
);

create index model_calls_owner_created_idx on public.model_calls (owner_id, created_at desc);
create index model_calls_scan_idx on public.model_calls (scan_id);

alter table public.model_calls enable row level security;

create policy "model_calls owner select" on public.model_calls
  for select to authenticated
  using (owner_id = auth.uid());

revoke insert, update, delete on public.model_calls from anon, authenticated;

-- 0012: admin observability. Aggregates only; owner ids are stored as
-- sha256(user id + OBS_SALT) in api_requests, never raw. RLS on, no browser
-- policies (service role only). Retention: 90 days via obs_prune().

-- ---------------------------------------------------------------- api_requests
create table if not exists public.api_requests (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  route text not null,
  status int not null,
  ms int not null,
  owner_hash text
);

create index if not exists api_requests_at_idx on public.api_requests (at);
create index if not exists api_requests_route_at_idx on public.api_requests (route, at);

alter table public.api_requests enable row level security;

-- ---------------------------------------------------------------- api_errors
create table if not exists public.api_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  route text not null,
  status int not null,
  code text not null,
  message text not null
);

create index if not exists api_errors_at_idx on public.api_errors (at);
create index if not exists api_errors_route_idx on public.api_errors (route, at);

alter table public.api_errors enable row level security;

-- ---------------------------------------------------------------- admin_audit
create table if not exists public.admin_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_id uuid not null,
  route text not null
);

create index if not exists admin_audit_at_idx on public.admin_audit (at);

alter table public.admin_audit enable row level security;

-- ---------------------------------------------------------------- menu_metrics_daily
create table if not exists public.menu_metrics_daily (
  day date primary key,
  views int not null default 0,
  unlocks int not null default 0,
  qr_scans int not null default 0
);

alter table public.menu_metrics_daily enable row level security;

-- ---------------------------------------------------------------- events allowlist
-- Keep EVERY value 0006 + 0011 allow; add qr_menu / locked / free_red.
alter table public.events drop constraint if exists events_source_check;

alter table public.events add constraint events_source_check check (source is null or source in (
  'gut-comfort',
  'ibs-low-fodmap',
  'lunchbox-check',
  'ultra-processed-score',
  'blood-sugar',
  'heart-blood-pressure',
  'pregnancy-breastfeeding',
  'halal-vegan-jain',
  'calorie-logging',
  'barcode',
  'label',
  'voice',
  'tap',
  'whatsapp',
  'native',
  'event-menus',
  'qr_menu',
  'locked',
  'free_red'
));

-- If any existing row violated the new allowlist, the ALTER above would have
-- failed — reaching this point means every existing row still passes.

-- ---------------------------------------------------------------- obs_prune
create or replace function public.obs_prune()
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.api_requests where at < now() - interval '90 days';
  delete from public.api_errors where at < now() - interval '90 days';
  delete from public.admin_audit where at < now() - interval '90 days';
  delete from public.events where created_at < now() - interval '90 days';
end;
$$;

-- ---------------------------------------------------------------- aggregates
-- All take (p_from, p_to); service role only; return counts, never ids.

create or replace function public.admin_kpis(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_span interval := p_to - p_from;
  v_prev_from timestamptz := p_from - v_span;
  v_scan int; v_scan_prev int;
  v_active int; v_active_prev int;
  v_cost numeric; v_cost_prev numeric;
  v_p95_label int; v_p95_label_prev int;
  v_p95_scan int; v_p95_scan_prev int;
  v_err numeric; v_err_prev numeric;
  v_w2 int; v_w2_prev int;
begin
  select count(distinct (owner_id, created_at, coalesce(barcode, ''))) into v_scan
    from public.scans where created_at >= p_from and created_at < p_to;
  select count(distinct (owner_id, created_at, coalesce(barcode, ''))) into v_scan_prev
    from public.scans where created_at >= v_prev_from and created_at < p_from;
  select count(distinct owner_hash) into v_active
    from public.api_requests where at >= p_from and at < p_to and owner_hash is not null;
  select count(distinct owner_hash) into v_active_prev
    from public.api_requests where at >= v_prev_from and at < p_from and owner_hash is not null;
  select coalesce(sum(cost_usd), 0) into v_cost
    from public.model_calls where created_at >= p_from and created_at < p_to;
  select coalesce(sum(cost_usd), 0) into v_cost_prev
    from public.model_calls where created_at >= v_prev_from and created_at < p_from;
  select coalesce(percentile_disc(0.95) within group (order by ms), 0)::int into v_p95_label
    from public.api_requests where route = '/api/label/read' and at >= p_from and at < p_to;
  select coalesce(percentile_disc(0.95) within group (order by ms), 0)::int into v_p95_label_prev
    from public.api_requests where route = '/api/label/read' and at >= v_prev_from and at < p_from;
  select coalesce(percentile_disc(0.95) within group (order by ms), 0)::int into v_p95_scan
    from public.api_requests where route = '/api/scan' and at >= p_from and at < p_to;
  select coalesce(percentile_disc(0.95) within group (order by ms), 0)::int into v_p95_scan_prev
    from public.api_requests where route = '/api/scan' and at >= v_prev_from and at < p_from;
  select
    (select count(*) from public.api_errors where at >= p_from and at < p_to)::numeric
    / greatest((select count(*) from public.api_requests where at >= p_from and at < p_to), 1)
    into v_err;
  select
    (select count(*) from public.api_errors where at >= v_prev_from and at < p_from)::numeric
    / greatest((select count(*) from public.api_requests where at >= v_prev_from and at < p_from), 1)
    into v_err_prev;

  -- Week-2 return for the latest cohort whose week-2 window is complete.
  with firsts as (
    select owner_id, min(created_at) as first_scan from public.scans group by owner_id
  ), latest as (
    select max(date_trunc('week', first_scan)) as wk
    from firsts where first_scan <= now() - interval '13 days'
  ), cohort as (
    select f.owner_id, f.first_scan from firsts f, latest l
    where date_trunc('week', f.first_scan) = l.wk
  )
  select case when count(*) = 0 then 0
    else 100 * count(*) filter (where exists (
      select 1 from public.scans s
      where s.owner_id = cohort.owner_id
        and s.created_at >= cohort.first_scan + interval '7 days'
        and s.created_at <  cohort.first_scan + interval '14 days'
    )) / count(*) end::int
  into v_w2 from cohort;

  return jsonb_build_object(
    'household_scans', jsonb_build_object('value', v_scan, 'prev', v_scan_prev),
    'active_households', jsonb_build_object('value', v_active, 'prev', v_active_prev),
    'cost_per_scan', jsonb_build_object(
      'value', case when v_scan = 0 then 0 else round(v_cost / v_scan, 4) end,
      'prev', case when v_scan_prev = 0 then 0 else round(v_cost_prev / v_scan_prev, 4) end),
    'p95_label', jsonb_build_object('value', v_p95_label, 'prev', v_p95_label_prev),
    'p95_scan', jsonb_build_object('value', v_p95_scan, 'prev', v_p95_scan_prev),
    'error_rate', jsonb_build_object('value', round(v_err, 4), 'prev', round(v_err_prev, 4)),
    'week2_return', jsonb_build_object('value', v_w2, 'prev', 0)
  );
end;
$$;

create or replace function public.admin_scans_daily(p_from timestamptz, p_to timestamptz)
returns jsonb language sql security definer set search_path = public stable as $$
  select coalesce(jsonb_agg(row_to_jsonb(t) order by t.day), '[]'::jsonb) from (
    select
      date_trunc('day', created_at)::date as day,
      count(distinct (owner_id, created_at, coalesce(barcode, ''))) filter (where source <> 'label_photo') as barcode,
      count(distinct (owner_id, created_at, coalesce(barcode, ''))) filter (where source = 'label_photo') as label
    from public.scans
    where created_at >= p_from and created_at < p_to
    group by 1
  ) t;
$$;

create or replace function public.admin_verdict_mix(p_from timestamptz, p_to timestamptz)
returns jsonb language sql security definer set search_path = public stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('status', status, 'count', c)), '[]'::jsonb) from (
    select coalesce(verdict->>'status', 'no_data') as status, count(*) as c
    from public.scans
    where created_at >= p_from and created_at < p_to
    group by 1 order by 2 desc
  ) t;
$$;

create or replace function public.admin_routing(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_rows jsonb;
  v_esc_recent numeric;
begin
  select coalesce(jsonb_agg(row_to_jsonb(t) order by t.kind, t.model_served), '[]'::jsonb) into v_rows from (
    select
      kind,
      coalesce(model_served, '(none)') as model_served,
      count(*) as calls,
      round(100 * avg(case when escalated then 1 else 0 end), 1) as escalation_pct,
      coalesce(percentile_disc(0.5) within group (order by latency_ms), 0)::int as p50,
      coalesce(percentile_disc(0.95) within group (order by latency_ms), 0)::int as p95,
      round(coalesce(avg(cost_usd), 0), 4) as avg_cost
    from public.model_calls
    where created_at >= p_from and created_at < p_to
    group by 1, 2
  ) t;

  -- Escalation rate over the last 20 label scans.
  with last20 as (
    select escalated from public.model_calls
    where kind in ('label', 'label_escalate')
    order by created_at desc limit 20
  )
  select case when count(*) = 0 then 0 else 100 * count(*) filter (where escalated) / count(*) end::numeric
  into v_esc_recent from last20;

  return jsonb_build_object('rows', v_rows, 'escalation_recent', round(v_esc_recent, 1));
end;
$$;

create or replace function public.admin_funnel(p_from timestamptz, p_to timestamptz)
returns jsonb language sql security definer set search_path = public stable as $$
  with opened as (
    select distinct owner_id from public.events
    where name = 'app_open' and created_at >= p_from and created_at < p_to and owner_id is not null
  )
  select jsonb_build_object(
    'app_open', (select count(*) from opened),
    'profile_created', (select count(*) from opened o where exists (
      select 1 from public.events e where e.owner_id = o.owner_id and e.name = 'profile_created'
        and e.created_at >= p_from and e.created_at < p_to)),
    'first_scan', (select count(*) from opened o where exists (
      select 1 from public.events e where e.owner_id = o.owner_id and e.name = 'first_scan'
        and e.created_at >= p_from and e.created_at < p_to)),
    'account_saved', (select count(*) from opened o where exists (
      select 1 from public.events e where e.owner_id = o.owner_id and e.name = 'account_saved'
        and e.created_at >= p_from and e.created_at < p_to)),
    'purchase', (select count(*) from opened o where exists (
      select 1 from public.events e where e.owner_id = o.owner_id and e.name = 'purchase'
        and e.created_at >= p_from and e.created_at < p_to))
  );
$$;

create or replace function public.admin_cohorts(p_from timestamptz, p_to timestamptz)
returns jsonb language sql security definer set search_path = public stable as $$
  with firsts as (
    select owner_id, min(created_at) as first_scan
    from public.scans
    where created_at < p_to
    group by owner_id
    having min(created_at) >= p_from
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'week', wk,
    'households', households,
    'week2', w2,
    'week3', w3
  ) order by wk), '[]'::jsonb) from (
    select
      date_trunc('week', first_scan) as wk,
      count(*) as households,
      count(*) filter (where exists (
        select 1 from public.scans s
        where s.owner_id = firsts.owner_id
          and s.created_at >= firsts.first_scan + interval '7 days'
          and s.created_at <  firsts.first_scan + interval '14 days')) as w2,
      count(*) filter (where exists (
        select 1 from public.scans s
        where s.owner_id = firsts.owner_id
          and s.created_at >= firsts.first_scan + interval '14 days'
          and s.created_at <  firsts.first_scan + interval '21 days')) as w3
    from firsts group by 1
  ) t;
$$;

create or replace function public.admin_errors(p_from timestamptz, p_to timestamptz)
returns jsonb language sql security definer set search_path = public stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'route', route, 'code', code, 'count', c, 'last_seen', last_seen
  ) order by c desc), '[]'::jsonb) from (
    select route, code, count(*) as c, max(at) as last_seen
    from public.api_errors
    where at >= now() - interval '24 hours'
    group by 1, 2
  ) t;
$$;

create or replace function public.admin_credits(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_revenue jsonb; v_packs jsonb;
  v_spent int; v_locked int; v_free int;
  v_share numeric;
begin
  select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount)), '[]'::jsonb)
  into v_revenue from (
    select currency, sum(amount) as amount from public.payment_orders
    where status = 'paid' and created_at >= p_from and created_at < p_to group by 1
  ) t;
  select coalesce(jsonb_agg(jsonb_build_object('pack', pack_id, 'sold', sold)), '[]'::jsonb)
  into v_packs from (
    select pack_id, count(*) as sold from public.payment_orders
    where status = 'paid' and created_at >= p_from and created_at < p_to group by 1
  ) t;
  select coalesce(sum(-delta) filter (where reason = 'scan'), 0)::int into v_spent
    from public.credit_ledger where created_at >= p_from and created_at < p_to;
  select count(*) into v_locked from public.events
    where name = 'scan_gate' and source = 'locked' and created_at >= p_from and created_at < p_to;
  select count(*) into v_free from public.events
    where name = 'scan_gate' and source = 'free_red' and created_at >= p_from and created_at < p_to;

  -- Share of households that bought within 24 h after seeing a locked result.
  with locked_hh as (
    select distinct owner_id from public.events
    where name = 'scan_gate' and source = 'locked'
      and created_at >= p_from and created_at < p_to and owner_id is not null
  )
  select case when count(*) = 0 then 0
    else 100 * count(*) filter (where exists (
      select 1 from public.payment_orders p
      where p.owner_id = locked_hh.owner_id and p.status = 'paid'
        and p.created_at >= (select max(e2.created_at) from public.events e2
            where e2.owner_id = locked_hh.owner_id and e2.name = 'scan_gate' and e2.source = 'locked')
        and p.created_at <  (select max(e2.created_at) from public.events e2
            where e2.owner_id = locked_hh.owner_id and e2.name = 'scan_gate' and e2.source = 'locked') + interval '24 hours'
    )) / count(*) end::numeric
  into v_share from locked_hh;

  return jsonb_build_object(
    'revenue', v_revenue,
    'packs', v_packs,
    'credits_spent', v_spent,
    'locked_shown', v_locked,
    'free_red_shown', v_free,
    'bought_after_locked_pct', round(v_share, 1)
  );
end;
$$;

-- Refresh menu_metrics_daily from source tables (views / unlocks / QR scans).
create or replace function public.admin_refresh_menu_metrics()
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.menu_metrics_daily (day, views, unlocks, qr_scans)
  select
    d::date,
    (select count(*) from public.events e where e.name = 'shared_page_view'
       and e.created_at >= d and e.created_at < d + interval '1 day'),
    (select count(*) from public.menu_unlocks u where u.created_at >= d and u.created_at < d + interval '1 day'),
    (select count(*) from public.events e where e.name = 'scan_gate' and e.source = 'qr_menu'
       and e.created_at >= d and e.created_at < d + interval '1 day')
  from generate_series(
    date_trunc('day', now() - interval '28 days'),
    date_trunc('day', now()),
    interval '1 day'
  ) d
  on conflict (day) do update
    set views = excluded.views, unlocks = excluded.unlocks, qr_scans = excluded.qr_scans;
end;
$$;

-- Extend the daily prune with the metrics refresh.
create or replace function public.obs_prune()
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.api_requests where at < now() - interval '90 days';
  delete from public.api_errors where at < now() - interval '90 days';
  delete from public.admin_audit where at < now() - interval '90 days';
  delete from public.events where created_at < now() - interval '90 days';
  perform public.admin_refresh_menu_metrics();
end;
$$;

-- Service role only: no execute for anon, authenticated or public.
revoke execute on function public.admin_kpis(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_scans_daily(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_verdict_mix(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_routing(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_funnel(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_cohorts(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_errors(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_credits(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_refresh_menu_metrics() from public, anon, authenticated;
revoke execute on function public.obs_prune() from public, anon, authenticated;

grant execute on function public.admin_kpis(timestamptz, timestamptz) to service_role;
grant execute on function public.admin_scans_daily(timestamptz, timestamptz) to service_role;
grant execute on function public.admin_verdict_mix(timestamptz, timestamptz) to service_role;
grant execute on function public.admin_routing(timestamptz, timestamptz) to service_role;
grant execute on function public.admin_funnel(timestamptz, timestamptz) to service_role;
grant execute on function public.admin_cohorts(timestamptz, timestamptz) to service_role;
grant execute on function public.admin_errors(timestamptz, timestamptz) to service_role;
grant execute on function public.admin_credits(timestamptz, timestamptz) to service_role;
grant execute on function public.obs_prune() to service_role;

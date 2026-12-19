-- Swaps caches, the chosen swap on scans, and the widened events allowlist.

-- Server-only caches: RLS on with no browser policies.
create table public.product_cache (
  barcode text primary key,
  kind text,
  json jsonb not null,
  fetched_at timestamptz not null default now()
);

alter table public.product_cache enable row level security;

create table public.off_search_cache (
  key text primary key,
  json jsonb not null,
  fetched_at timestamptz not null default now()
);

alter table public.off_search_cache enable row level security;

-- The swap the user chose to buy instead of the scanned product.
alter table public.scans add column swapped_to text null;

-- events: signed-out page views need a nullable owner and source, and the
-- allowlists gain the app's event names and sources.
alter table public.events alter column owner_id drop not null;
alter table public.events alter column source drop not null;

alter table public.events drop constraint events_name_check;
alter table public.events add constraint events_name_check check (name in (
  'notify_me',
  'app_open',
  'install_prompt_shown',
  'install_accepted',
  'profile_created',
  'voice_setup_started',
  'voice_setup_saved',
  'first_scan',
  'account_saved',
  'purchase',
  'swap_taken',
  'share',
  'shared_page_view',
  'shared_page_cta',
  'scan_gate'
));

alter table public.events drop constraint events_source_check;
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
  'native'
));

-- 0011: allow 'event-menus' as a notify_me source (the permanent demo card in Coming soon).
-- Keeps every source 0006 added; source stays nullable (public page views insert null).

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
  'event-menus'
));

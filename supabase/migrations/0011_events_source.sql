-- 0011: allow 'event-menus' as a notify_me source (the permanent demo card in Coming soon).
-- Source stays nullable (0006): public page views insert source null.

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
  'event-menus'
));

-- Voice setup: speech-to-text (Whisper translation) calls are logged too.
alter table public.model_calls drop constraint model_calls_kind_check;
alter table public.model_calls add constraint model_calls_kind_check
  check (kind in ('label', 'label_escalate', 'onboarding', 'asr'));

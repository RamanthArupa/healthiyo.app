-- Scans are written by the server only (service role); the browser never inserts.
drop policy if exists "scans owner insert" on public.scans;

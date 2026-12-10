-- Run once in your Supabase project (SQL Editor → New query → paste → Run).
--
-- Who can do what:
--   * Browsers (anon / authenticated): read the public columns track, name, time. Nothing else.
--   * No client can insert, update or delete. Times are written only by the submit-time
--     Edge Function (supabase/functions/submit-time), which checks the time and the name
--     and writes with the service role key.

create table if not exists public.times (
  id bigint generated always as identity primary key,
  track text not null check (track in ('meadow', 'forest', 'neon', 'desert', 'frost', 'candy', 'volcano', 'bay')),
  name text not null check (char_length(name) between 1 and 16),
  time real not null check (time > 20 and time < 3600),
  created_at timestamptz not null default now()
);

create index if not exists times_track_time on public.times (track, time);

alter table public.times enable row level security;
alter table public.times force row level security;

-- Remove the old open-insert policy if this project was set up with an earlier version.
drop policy if exists "anyone can add a time" on public.times;
drop policy if exists "anyone can read times" on public.times;
create policy "anyone can read times" on public.times for select to anon, authenticated using (true);

-- Column-level access: browsers may read only the public columns, and may not write at all.
revoke all on public.times from anon, authenticated;
grant select (track, name, time) on public.times to anon, authenticated;

-- The submit-time Edge Function writes as service_role (it bypasses RLS but still needs table privileges).
grant usage on schema public to service_role;
grant select, insert, delete on public.times to service_role; -- delete: the function removes a racer's beaten times

-- This week's board: times since Monday 00:00 UTC, same three public columns, read-only.
create or replace view public.times_week as
  select track, name, time from public.times
  where created_at >= date_trunc('week', now() at time zone 'utc') at time zone 'utc';
revoke all on public.times_week from anon, authenticated;
grant select on public.times_week to anon, authenticated;

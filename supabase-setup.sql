-- Run this once in your Supabase project (SQL Editor → New query → paste → Run).
-- Creates the time-trial table. Anyone can read times and add a time; nobody can edit or delete them.

create table public.times (
  id bigint generated always as identity primary key,
  track text not null check (track in ('meadow', 'forest', 'neon', 'desert', 'frost', 'candy', 'volcano', 'bay')),
  name text not null check (char_length(name) between 1 and 16),
  time real not null check (time > 20 and time < 3600),
  created_at timestamptz not null default now()
);

create index times_track_time on public.times (track, time);

alter table public.times enable row level security;

create policy "anyone can read times" on public.times for select using (true);
create policy "anyone can add a time" on public.times for insert with check (true);

-- let the game's public key read and add (needed when "Grant API access to new tables" is off)
grant select, insert on public.times to anon, authenticated;

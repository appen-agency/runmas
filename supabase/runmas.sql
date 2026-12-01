-- 12 Days of Runmas — Supabase schema
-- Run once in the Supabase SQL editor (or as a migration).
-- All writes go through SECURITY DEFINER functions, so clients can only read their own rows.

-- ───────────────────────── Season ─────────────────────────
create or replace function public.runmas_season()
returns table (first_day date, last_start date, last_day date)
language sql immutable as $$
  select date '2026-12-01', date '2026-12-20', date '2026-12-31';
$$;

-- ───────────────────────── Tables ─────────────────────────
create table if not exists public.flocks (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 40),
  invite_code text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 6)),
  created_by  uuid references auth.users(id) on delete set null,  -- flock outlives its creator
  created_at  timestamptz not null default now()
);

create table if not exists public.players (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 30),
  unit         text not null check (unit in ('partridge', 'dove', 'lord', 'time')),
  timezone     text not null default 'Europe/London',
  flock_id     uuid references public.flocks(id) on delete set null,
  created_at   timestamptz not null default now()
);

create table if not exists public.attempts (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid not null references public.players(id) on delete cascade,
  start_date date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.logs (
  id          uuid primary key default gen_random_uuid(),
  attempt_id  uuid not null references public.attempts(id) on delete cascade,
  player_id   uuid not null references public.players(id) on delete cascade,
  day_number  int  not null check (day_number between 1 and 12),
  run_date    date not null,
  side_quest  boolean not null default false,
  link        text check (link is null or (link ~* '^https?://' and char_length(link) <= 500)),
  amount      numeric(7,2) check (amount is null or amount > 0),   -- actual distance/time, in the tier's unit
  bonus       int  not null default 0 check (bonus between 0 and 12),
  created_at  timestamptz not null default now(),
  unique (attempt_id, day_number),
  unique (player_id, run_date)
);

-- Safe to re-run on a database created before distance bonuses existed
alter table public.logs add column if not exists amount numeric(7,2) check (amount is null or amount > 0);
alter table public.logs add column if not exists bonus int not null default 0 check (bonus between 0 and 12);

-- Safe to re-run on a database where deleting a creator deleted their flock
alter table public.flocks alter column created_by drop not null;
alter table public.flocks drop constraint if exists flocks_created_by_fkey;
alter table public.flocks add constraint flocks_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

create index if not exists logs_run_date_idx on public.logs (run_date);
create index if not exists attempts_player_idx on public.attempts (player_id, created_at desc);
create index if not exists players_flock_idx on public.players (flock_id);

-- ───────────────────────── RLS (read own rows only) ─────────────────────────
alter table public.flocks   enable row level security;
alter table public.players  enable row level security;
alter table public.attempts enable row level security;
alter table public.logs     enable row level security;

drop policy if exists "read own player" on public.players;
create policy "read own player" on public.players for select using (id = auth.uid());

drop policy if exists "read own attempts" on public.attempts;
create policy "read own attempts" on public.attempts for select using (player_id = auth.uid());

drop policy if exists "read own logs" on public.logs;
create policy "read own logs" on public.logs for select using (player_id = auth.uid());

drop policy if exists "read own flock" on public.flocks;
create policy "read own flock" on public.flocks for select
  using (id = (select flock_id from public.players where id = auth.uid()));

-- ───────────────────────── Player setup ─────────────────────────
create or replace function public.save_player(p_display_name text, p_unit text, p_timezone text)
returns public.players
language plpgsql security definer set search_path = public as $$
declare v public.players;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'Unknown timezone: %', p_timezone;
  end if;
  insert into players (id, display_name, unit, timezone)
  values (auth.uid(), trim(p_display_name), p_unit, p_timezone)
  on conflict (id) do update
    set display_name = excluded.display_name, unit = excluded.unit, timezone = excluded.timezone
  returning * into v;
  return v;
end $$;

-- ───────────────────────── Tiers ─────────────────────────
-- Size of one unit per tier: Day N target = N × unit.
create or replace function public.tier_unit(p_unit text)
returns numeric language sql immutable as $$
  select case p_unit when 'partridge' then 0.5 when 'dove' then 1 when 'lord' then 1 when 'time' then 5 end::numeric;
$$;

-- ───────────────────────── Logging a day ─────────────────────────
-- Day N is the player's Nth consecutive day. A missed day breaks the streak;
-- the next log starts a fresh attempt (allowed until 20 Dec). Yesterday can be
-- logged until 12:00 local time.
-- Distance bonus: +1 gift per whole extra unit beyond the day's target, max 12 a day.
drop function if exists public.log_day(boolean, boolean, text);
create or replace function public.log_day(
  p_yesterday  boolean default false,
  p_side_quest boolean default false,
  p_link       text    default null,
  p_amount     numeric default null
)
returns public.logs
language plpgsql security definer set search_path = public as $$
declare
  s         record;
  v_player  players;
  v_local   timestamp;
  v_target  date;
  v_attempt attempts;
  v_last    logs;
  v_day     int;
  v_log     logs;
  v_per     numeric;
  v_target_amount numeric;
  v_bonus   int := 0;
begin
  select * into s from runmas_season();
  select * into v_player from players where id = auth.uid();
  if not found then raise exception 'Set up your profile first'; end if;

  v_local  := now() at time zone v_player.timezone;
  v_target := v_local::date - (case when p_yesterday then 1 else 0 end);

  if p_yesterday and v_local::time >= time '12:00' then
    raise exception 'Too late to log yesterday: the grace period ends at midday';
  end if;
  if v_target < s.first_day or v_target > s.last_day then
    raise exception 'Runmas runs from 1 to 31 December';
  end if;
  if exists (select 1 from logs where player_id = v_player.id and run_date = v_target) then
    raise exception 'You have already logged that day';
  end if;
  if exists (select 1 from logs where player_id = v_player.id and run_date > v_target) then
    raise exception 'You have already logged a later day';
  end if;

  select * into v_attempt from attempts
   where player_id = v_player.id order by created_at desc limit 1;
  if found then
    select * into v_last from logs
     where attempt_id = v_attempt.id order by day_number desc limit 1;
  end if;

  if v_last.id is not null and v_last.day_number = 12 then
    raise exception 'You have already finished your 12 Days of Runmas';
  end if;

  if v_last.id is not null and v_last.run_date = v_target - 1 then
    v_day := v_last.day_number + 1;
  else
    if v_target > s.last_start then
      raise exception 'The last day to start a 12-day streak was 20 December';
    end if;
    insert into attempts (player_id, start_date) values (v_player.id, v_target)
    returning * into v_attempt;
    v_day := 1;
  end if;

  v_per := tier_unit(v_player.unit);
  v_target_amount := v_per * v_day;
  if p_amount is not null then
    if p_amount < v_target_amount then
      raise exception 'Day % needs at least % (you entered %)', v_day, v_target_amount, p_amount;
    end if;
    if p_amount > 1000 then raise exception 'That looks like a typo: % is a lot', p_amount; end if;
    v_bonus := least(12, floor((p_amount - v_target_amount) / v_per))::int;
  end if;

  insert into logs (attempt_id, player_id, day_number, run_date, side_quest, link, amount, bonus)
  values (v_attempt.id, v_player.id, v_day, v_target,
          coalesce(p_side_quest, false), nullif(trim(p_link), ''), p_amount, v_bonus)
  returning * into v_log;
  return v_log;
end $$;

-- ───────────────────────── Flocks ─────────────────────────
create or replace function public.create_flock(p_name text)
returns public.flocks
language plpgsql security definer set search_path = public as $$
declare v flocks;
begin
  if not exists (select 1 from players where id = auth.uid()) then
    raise exception 'Set up your profile first';
  end if;
  insert into flocks (name, created_by) values (trim(p_name), auth.uid()) returning * into v;
  update players set flock_id = v.id where id = auth.uid();
  return v;
end $$;

create or replace function public.join_flock(p_code text)
returns public.flocks
language plpgsql security definer set search_path = public as $$
declare v flocks;
begin
  if not exists (select 1 from players where id = auth.uid()) then
    raise exception 'Set up your profile first';
  end if;
  select * into v from flocks where invite_code = upper(trim(p_code));
  if not found then raise exception 'No flock found with that code'; end if;
  update players set flock_id = v.id where id = auth.uid();
  return v;
end $$;

create or replace function public.leave_flock()
returns void
language sql security definer set search_path = public as $$
  update players set flock_id = null where id = auth.uid();
$$;

-- ───────────────────────── Account deletion ─────────────────────────
-- Deleting the auth user cascades to players, attempts and logs.
create or replace function public.delete_account()
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from auth.users where id = auth.uid();
end $$;

-- ───────────────────────── Public reads ─────────────────────────
-- Gifts: completing day N earns N(N+1)/2 (that verse of the song), +1 per side quest.
-- Plus up to 12 a day in distance bonus. A full streak is 364 gifts before bonuses.
create or replace function public.leaderboard(p_flock uuid default null, p_limit int default 100)
returns table (display_name text, flock_name text, gifts int, days int, status text, is_me boolean)
language sql stable security definer set search_path = public as $$
  with per_attempt as (
    select a.id, a.player_id, a.created_at,
           count(l.id)::int as days,
           coalesce(sum(l.day_number * (l.day_number + 1) / 2
                        + case when l.side_quest then 1 else 0 end + l.bonus), 0)::int as gifts,
           max(l.run_date) as last_date
      from attempts a join logs l on l.attempt_id = a.id
     group by a.id
  ),
  best as (
    select distinct on (player_id) player_id, gifts
      from per_attempt order by player_id, gifts desc
  ),
  latest as (
    select distinct on (player_id) player_id, days, last_date
      from per_attempt order by player_id, created_at desc
  )
  select p.display_name, f.name, b.gifts, lt.days,
         case
           when lt.days = 12 then 'complete'
           when lt.last_date >= (now() at time zone p.timezone)::date - 1 then 'active'
           when lt.last_date = (now() at time zone p.timezone)::date - 2
                and (now() at time zone p.timezone)::time < time '12:00' then 'active'
           else 'broken'
         end,
         p.id = auth.uid()
    from players p
    join best   b  on b.player_id  = p.id
    join latest lt on lt.player_id = p.id
    left join flocks f on f.id = p.flock_id
   where p_flock is null or p.flock_id = p_flock
   order by b.gifts desc, lt.days desc, p.display_name
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

create or replace function public.runmas_stats()
returns table (players int, running_today int, finishers int)
language sql stable security definer set search_path = public as $$
  select (select count(*) from players)::int,
         (select count(distinct player_id) from logs
           where run_date = (now() at time zone 'Europe/London')::date)::int,
         (select count(distinct player_id) from logs where day_number = 12)::int;
$$;

-- ───────────────────────── Grants ─────────────────────────
revoke all on function public.save_player(text, text, text)      from public, anon;
revoke all on function public.log_day(boolean, boolean, text, numeric) from public, anon;
revoke all on function public.create_flock(text)                 from public, anon;
revoke all on function public.join_flock(text)                   from public, anon;
revoke all on function public.leave_flock()                      from public, anon;
revoke all on function public.delete_account()                   from public, anon;
grant execute on function public.save_player(text, text, text)   to authenticated;
grant execute on function public.log_day(boolean, boolean, text, numeric) to authenticated;
grant execute on function public.create_flock(text)              to authenticated;
grant execute on function public.join_flock(text)                to authenticated;
grant execute on function public.leave_flock()                   to authenticated;
grant execute on function public.delete_account()                to authenticated;
grant execute on function public.leaderboard(uuid, int)          to anon, authenticated;
grant execute on function public.runmas_stats()                  to anon, authenticated;
grant execute on function public.runmas_season()                 to anon, authenticated;

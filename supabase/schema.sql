-- ============================================================================
-- TripSplit — Production PostgreSQL Schema, RLS, Realtime & Atomic RPCs (v1)
--
-- Run this entire file in the Supabase SQL Editor. It is 100% idempotent
-- (safe to re-run).
--
-- Dashboard Prerequisites:
--   1. Authentication -> Providers -> Anonymous Sign-Ins -> Enable
--   2. Authentication -> Rate Limits -> Anonymous Sign-Ins -> Raise from 30/hr
--      (e.g. to 300/hr) so hackathon evaluators on shared venue Wi-Fi never
--      hit IP rate limits.
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 1. ENUMS
-- ============================================================================
do $$ begin
  create type public.member_role as enum ('admin', 'member');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.trip_status as enum ('active', 'closed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.travel_mode as enum ('car', 'bus', 'train', 'flight', 'bike', 'walk', 'ferry', 'other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.expense_category as enum ('stay', 'food', 'transport', 'activities', 'shopping', 'other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.split_type as enum ('equal', 'exact', 'shares', 'percent');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.split_scope as enum ('everyone', 'selected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_method as enum ('cash', 'upi', 'bank', 'card', 'other');
exception when duplicate_object then null; end $$;

-- ============================================================================
-- 2. TABLES & INDEXES
-- ============================================================================

create table if not exists public.trips (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(btrim(name)) between 1 and 80),
  start_date        date not null,
  end_date          date not null,
  currency          char(3) not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  currency_exponent smallint not null default 2 check (currency_exponent in (0, 2, 3)),
  timezone          text not null default 'Asia/Kolkata',
  join_code         text not null unique check (join_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  status            public.trip_status not null default 'active',
  closed_at         timestamptz,
  closed_by         uuid,
  budget_minor      bigint check (budget_minor is null or (budget_minor > 0 and budget_minor <= 100000000000)),
  is_demo           boolean not null default false,
  demo_mode         text check (demo_mode is null or demo_mode in ('guided', 'completed')),
  created_by        uuid references auth.users(id) on delete set null,
  version           integer not null default 1,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint trips_dates_chk  check (end_date >= start_date),
  constraint trips_closed_chk check ((status = 'closed') = (closed_at is not null))
);

create table if not exists public.trip_members (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips(id) on delete cascade,
  user_id      uuid references auth.users(id) on delete set null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  role         public.member_role not null default 'member',
  joined_at    timestamptz not null default now(),
  left_at      timestamptz,
  color        text not null default '#4F46E5' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  upi_id       text,
  avatar_url   text,
  join_order   integer not null default 0,
  version      integer not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint trip_members_trip_id_uq unique (trip_id, id),
  constraint trip_members_upi_id_check check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,255}@[A-Za-z]{2,64}$'),
  constraint trip_members_avatar_url_check check (avatar_url is null or char_length(avatar_url) <= 45000),
  constraint members_window_chk check (left_at is null or left_at > joined_at)
);

-- Ensure idempotent upgrades on existing installations
alter table public.trips add column if not exists demo_mode text check (demo_mode is null or demo_mode in ('guided', 'completed'));
alter table public.trip_members add column if not exists join_order integer not null default 0;
alter table public.trip_members add column if not exists avatar_url text;
alter table public.trip_members drop constraint if exists trip_members_upi_id_check;
alter table public.trip_members add constraint trip_members_upi_id_check
  check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,255}@[A-Za-z]{2,64}$');
alter table public.trip_members drop constraint if exists trip_members_avatar_url_check;
alter table public.trip_members add constraint trip_members_avatar_url_check
  check (avatar_url is null or char_length(avatar_url) <= 45000);

create unique index if not exists trip_members_user_uq
  on public.trip_members (trip_id, user_id) where user_id is not null;
create unique index if not exists trip_members_name_uq
  on public.trip_members (trip_id, lower(btrim(display_name)));
create index if not exists trip_members_user_idx
  on public.trip_members (user_id);

create table if not exists public.stops (
  id                   uuid primary key default gen_random_uuid(),
  trip_id              uuid not null references public.trips(id) on delete cascade,
  position             integer,
  name                 text not null check (char_length(btrim(name)) between 1 and 80),
  place_label          text check (place_label is null or char_length(place_label) <= 200),
  lat                  double precision check (lat is null or (lat between -90 and 90)),
  lng                  double precision check (lng is null or (lng between -180 and 180)),
  arrive_at            timestamptz,
  depart_at            timestamptz,
  stay_minutes         integer check (stay_minutes is null or stay_minutes >= 0),
  notes                text check (notes is null or char_length(notes) <= 2000),
  -- Inbound journey from previous stop -> this stop (NULL iff position = 0)
  leg_mode             public.travel_mode,
  leg_notes            text check (leg_notes is null or char_length(leg_notes) <= 500),
  leg_duration_minutes integer check (leg_duration_minutes is null or leg_duration_minutes >= 0),
  leg_distance_km      numeric(8, 1) check (leg_distance_km is null or leg_distance_km >= 0),
  created_by           uuid,
  updated_by           uuid,
  version              integer not null default 1,
  deleted_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint stops_trip_id_uq  unique (trip_id, id),
  constraint stops_position_uq unique (trip_id, position) deferrable initially deferred,
  constraint stops_deleted_pos check ((deleted_at is null) = (position is not null)),
  constraint stops_times_chk   check (arrive_at is null or depart_at is null or depart_at >= arrive_at),
  constraint stops_coords_chk  check ((lat is null) = (lng is null))
);

create index if not exists stops_trip_live_idx
  on public.stops (trip_id, position) where deleted_at is null;

create table if not exists public.expenses (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips(id) on delete cascade,
  title        text not null check (char_length(btrim(title)) between 1 and 100),
  amount_minor bigint not null check (amount_minor > 0 and amount_minor <= 100000000000),
  category     public.expense_category not null default 'other',
  occurred_on  date not null,
  occurred_at  timestamptz,
  paid_by      uuid not null,
  split_type   public.split_type not null default 'equal',
  split_scope  public.split_scope not null default 'everyone',
  is_fixed     boolean not null default false,
  stop_id      uuid,
  notes        text check (notes is null or char_length(notes) <= 1000),
  created_by   uuid not null,
  updated_by   uuid,
  version      integer not null default 1,
  deleted_at   timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint expenses_trip_id_uq unique (trip_id, id),
  constraint expenses_payer_fk   foreign key (trip_id, paid_by)    references public.trip_members (trip_id, id),
  constraint expenses_creator_fk foreign key (trip_id, created_by) references public.trip_members (trip_id, id),
  constraint expenses_stop_fk    foreign key (trip_id, stop_id)    references public.stops (trip_id, id),
  constraint expenses_scope_chk  check (split_scope = 'selected' or split_type = 'equal')
);

create index if not exists expenses_trip_live_idx
  on public.expenses (trip_id, occurred_on) where deleted_at is null;

create table if not exists public.expense_splits (
  expense_id       uuid not null,
  trip_id          uuid not null,
  member_id        uuid not null,
  value            bigint check (value is null or value >= 0),
  include_override boolean not null default false,
  primary key (expense_id, member_id),
  constraint splits_expense_fk foreign key (trip_id, expense_id) references public.expenses (trip_id, id) on delete cascade,
  constraint splits_member_fk  foreign key (trip_id, member_id)  references public.trip_members (trip_id, id)
);

create index if not exists expense_splits_trip_idx
  on public.expense_splits (trip_id, expense_id);

create table if not exists public.payments (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips(id) on delete cascade,
  from_member  uuid not null,
  to_member    uuid not null,
  amount_minor bigint not null check (amount_minor > 0 and amount_minor <= 100000000000),
  paid_on      date not null,
  method       public.payment_method not null default 'upi',
  note         text check (note is null or char_length(note) <= 300),
  created_by   uuid not null,
  version      integer not null default 1,
  deleted_at   timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint payments_from_fk    foreign key (trip_id, from_member) references public.trip_members (trip_id, id),
  constraint payments_to_fk      foreign key (trip_id, to_member)   references public.trip_members (trip_id, id),
  constraint payments_creator_fk foreign key (trip_id, created_by)  references public.trip_members (trip_id, id),
  constraint payments_self_chk   check (from_member <> to_member)
);

create index if not exists payments_trip_live_idx
  on public.payments (trip_id, paid_on) where deleted_at is null;

create table if not exists public.activity_log (
  id              bigint generated always as identity primary key,
  trip_id         uuid not null references public.trips(id) on delete cascade,
  actor_member_id uuid,
  verb            text not null,
  entity_type     text not null,
  entity_id       uuid,
  details         jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create index if not exists activity_trip_idx
  on public.activity_log (trip_id, created_at desc);

-- ============================================================================
-- 3. TRIGGERS (Optimistic Locking Version Bump)
-- ============================================================================

create or replace function public._touch_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version    := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['trips', 'trip_members', 'stops', 'expenses', 'payments'] loop
    execute format('drop trigger if exists trg_touch_%I on public.%I', t, t);
    execute format(
      'create trigger trg_touch_%I before update on public.%I for each row execute function public._touch_row()',
      t, t
    );
  end loop;
end $$;

-- ============================================================================
-- 4. AUTH / RLS HELPERS & POLICIES (Read-Only Direct Access, RPC-Only Writes)
-- ============================================================================

create or replace function public.my_member_id(p_trip uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id
  from public.trip_members
  where trip_id = p_trip
    and user_id = (select auth.uid())
  limit 1
$$;

create or replace function public.is_trip_member(p_trip uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.trip_members
    where trip_id = p_trip
      and user_id = (select auth.uid())
  )
$$;

create or replace function public.is_trip_admin(p_trip uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.trip_members
    where trip_id = p_trip
      and user_id = (select auth.uid())
      and role = 'admin'
  )
$$;

alter table public.trips          enable row level security;
alter table public.trip_members   enable row level security;
alter table public.stops          enable row level security;
alter table public.expenses       enable row level security;
alter table public.expense_splits enable row level security;
alter table public.payments       enable row level security;
alter table public.activity_log   enable row level security;

drop policy if exists trips_read    on public.trips;
drop policy if exists members_read  on public.trip_members;
drop policy if exists stops_read    on public.stops;
drop policy if exists expenses_read on public.expenses;
drop policy if exists splits_read   on public.expense_splits;
drop policy if exists payments_read on public.payments;
drop policy if exists activity_read on public.activity_log;

create policy trips_read    on public.trips          for select to authenticated using (public.is_trip_member(id));
create policy members_read  on public.trip_members   for select to authenticated using (public.is_trip_member(trip_id));
create policy stops_read    on public.stops          for select to authenticated using (public.is_trip_member(trip_id));
create policy expenses_read on public.expenses       for select to authenticated using (public.is_trip_member(trip_id));
create policy splits_read   on public.expense_splits for select to authenticated using (public.is_trip_member(trip_id));
create policy payments_read on public.payments       for select to authenticated using (public.is_trip_member(trip_id));
create policy activity_read on public.activity_log   for select to authenticated using (public.is_trip_member(trip_id));

-- ============================================================================
-- 5. INTERNAL HELPERS (Private to Schema, Revoked from Client Roles)
-- ============================================================================

create or replace function public._generate_join_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes    bytea;
  v_code     text;
  i          integer;
begin
  loop
    v_bytes := extensions.gen_random_bytes(6);
    v_code  := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.trips where join_code = v_code);
  end loop;
  return v_code;
end;
$$;

create or replace function public._pick_color(p_index integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select (array[
    '#4F46E5', '#0D9488', '#EA580C', '#DB2777',
    '#7C3AED', '#0284C7', '#16A34A', '#D97706'
  ])[(abs(coalesce(p_index, 0)) % 8) + 1]
$$;

create or replace function public._log_activity(
  p_trip_id     uuid,
  p_actor_id    uuid,
  p_verb        text,
  p_entity_type text,
  p_entity_id   uuid,
  p_details     jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('tripsplit.seeding', true), '') = 'on' then
    return;
  end if;
  insert into public.activity_log (trip_id, actor_member_id, verb, entity_type, entity_id, details)
  values (p_trip_id, p_actor_id, p_verb, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb));
end;
$$;

create or replace function public._require_member(p_trip_id uuid)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me public.trip_members;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'PT401';
  end if;
  select * into v_me
  from public.trip_members
  where trip_id = p_trip_id
    and user_id = auth.uid();
  if not found then
    raise exception 'NOT_A_MEMBER' using errcode = 'PT403';
  end if;
  return v_me;
end;
$$;

create or replace function public._require_admin(p_trip_id uuid)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me public.trip_members;
begin
  v_me := public._require_member(p_trip_id);
  if v_me.role <> 'admin' then
    raise exception 'ADMIN_REQUIRED' using errcode = 'PT403';
  end if;
  return v_me;
end;
$$;

create or replace function public._normalize_route(p_trip_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with ordered as (
    select id, (row_number() over (order by position asc, created_at asc, id asc)) - 1 as new_pos
    from public.stops
    where trip_id = p_trip_id
      and deleted_at is null
  )
  update public.stops s
  set
    position             = o.new_pos,
    leg_mode             = case when o.new_pos = 0 then null else coalesce(s.leg_mode, 'car'::public.travel_mode) end,
    leg_notes            = case when o.new_pos = 0 then null else s.leg_notes end,
    leg_duration_minutes = case when o.new_pos = 0 then null else s.leg_duration_minutes end,
    leg_distance_km      = case when o.new_pos = 0 then null else s.leg_distance_km end
  from ordered o
  where s.id = o.id
    and (
      s.position is distinct from o.new_pos
      or (o.new_pos = 0 and (s.leg_mode is not null or s.leg_notes is not null or s.leg_duration_minutes is not null or s.leg_distance_km is not null))
      or (o.new_pos > 0 and s.leg_mode is null)
    );
end;
$$;

create or replace function public._is_member_eligible(
  p_member      public.trip_members,
  p_occurred_on date,
  p_occurred_at timestamptz,
  p_timezone    text
)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_join_day  date;
  v_leave_day date;
begin
  if p_occurred_at is not null then
    if p_occurred_at < p_member.joined_at then
      return false;
    end if;
    if p_member.left_at is not null and p_occurred_at >= p_member.left_at then
      return false;
    end if;
    return true;
  end if;

  v_join_day := (p_member.joined_at at time zone p_timezone)::date;
  if p_occurred_on < v_join_day then
    return false;
  end if;

  if p_member.left_at is not null then
    v_leave_day := ((p_member.left_at - interval '1 millisecond') at time zone p_timezone)::date;
    if p_occurred_on > v_leave_day then
      return false;
    end if;
  end if;

  return true;
end;
$$;

create or replace function public._validate_expense(p_expense_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exp            public.expenses;
  v_trip           public.trips;
  v_split_count    integer;
  v_sum            bigint;
  v_eligible_count integer;
  v_bad_member     text;
begin
  select * into v_exp from public.expenses where id = p_expense_id;
  if not found then
    raise exception 'EXPENSE_NOT_FOUND' using errcode = 'PT404';
  end if;
  select * into v_trip from public.trips where id = v_exp.trip_id;

  if v_exp.occurred_on > v_trip.end_date then
    raise exception 'EXPENSE_AFTER_TRIP_END' using errcode = 'PT422',
      detail = format('Expense date (%s) cannot be after the trip end date (%s).', v_exp.occurred_on, v_trip.end_date);
  end if;
  if not v_exp.is_fixed and v_exp.occurred_on < v_trip.start_date then
    raise exception 'EXPENSE_BEFORE_TRIP_START' using errcode = 'PT422',
      detail = format('Expense date (%s) is before the trip start date (%s). Tick "Up-Front / Fixed Booking" if paid in advance.', v_exp.occurred_on, v_trip.start_date);
  end if;

  if v_exp.split_scope = 'everyone' then
    if v_exp.split_type <> 'equal' then
      raise exception 'INVALID_SCOPE' using errcode = 'PT422',
        detail = '"Everyone" scope can only be used with an equal split.';
    end if;
    -- Only admin override rows are allowed when scope = 'everyone'
    if exists (
      select 1 from public.expense_splits
      where expense_id = p_expense_id and not include_override
    ) then
      raise exception 'INVALID_SCOPE_SPLITS' using errcode = 'PT422';
    end if;

    select count(*) into v_eligible_count
    from public.trip_members m
    where m.trip_id = v_exp.trip_id
      and (
        public._is_member_eligible(m, v_exp.occurred_on, v_exp.occurred_at, v_trip.timezone)
        or exists (
          select 1 from public.expense_splits s
          where s.expense_id = p_expense_id and s.member_id = m.id and s.include_override
        )
      );

    if v_eligible_count = 0 then
      raise exception 'NO_ELIGIBLE_PARTICIPANTS' using errcode = 'PT422',
        detail = 'Nobody was on the trip on this date.';
    end if;
    return;
  end if;

  -- Selected scope
  select count(*), coalesce(sum(value), 0)
  into v_split_count, v_sum
  from public.expense_splits
  where expense_id = p_expense_id;

  if v_split_count = 0 then
    raise exception 'NO_PARTICIPANTS' using errcode = 'PT422',
      detail = 'Select at least one person to split this expense with.';
  end if;

  select m.display_name into v_bad_member
  from public.expense_splits s
  join public.trip_members m on m.trip_id = s.trip_id and m.id = s.member_id
  where s.expense_id = p_expense_id
    and not s.include_override
    and not public._is_member_eligible(m, v_exp.occurred_on, v_exp.occurred_at, v_trip.timezone)
  limit 1;

  if v_bad_member is not null then
    raise exception 'INELIGIBLE_PARTICIPANT' using errcode = 'PT422',
      detail = format('%s was not active on the trip on this expense date (admin override required).', v_bad_member);
  end if;

  if v_exp.split_type = 'exact' then
    if exists (select 1 from public.expense_splits where expense_id = p_expense_id and value is null) then
      raise exception 'INVALID_SHARE_VALUE' using errcode = 'PT422';
    end if;
    if v_sum <> v_exp.amount_minor then
      raise exception 'EXACT_SUM_MISMATCH' using errcode = 'PT422',
        detail = jsonb_build_object('sum', v_sum, 'amount', v_exp.amount_minor)::text;
    end if;
  elsif v_exp.split_type = 'percent' then
    if exists (
      select 1 from public.expense_splits
      where expense_id = p_expense_id and (value is null or value < 0 or value > 10000)
    ) then
      raise exception 'INVALID_SHARE_VALUE' using errcode = 'PT422';
    end if;
    if v_sum <> 10000 then
      raise exception 'PERCENT_SUM_MISMATCH' using errcode = 'PT422',
        detail = jsonb_build_object('sum', v_sum)::text;
    end if;
  elsif v_exp.split_type = 'shares' then
    if exists (
      select 1 from public.expense_splits
      where expense_id = p_expense_id and (value is null or value <= 0 or value > 1000000)
    ) then
      raise exception 'INVALID_SHARE_VALUE' using errcode = 'PT422';
    end if;
  end if;
end;
$$;

-- ============================================================================
-- 6. PUBLIC RPCs — TRIP & MEMBERSHIP
-- ============================================================================

create or replace function public.create_trip(
  p_name              text,
  p_start_date        date,
  p_end_date          date,
  p_currency          text default 'INR',
  p_currency_exponent smallint default 2,
  p_timezone          text default 'Asia/Kolkata',
  p_origin            jsonb default '{}'::jsonb,
  p_destination       jsonb default '{}'::jsonb,
  p_my_name           text default 'Trip Admin',
  p_budget_minor      bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_tz        text := coalesce(nullif(btrim(p_timezone), ''), 'Asia/Kolkata');
  v_code      text;
  v_trip_id   uuid;
  v_member_id uuid;
  v_orig_name text := btrim(coalesce(p_origin->>'name', ''));
  v_dest_name text := btrim(coalesce(p_destination->>'name', ''));
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'PT401';
  end if;
  if v_orig_name = '' or v_dest_name = '' then
    raise exception 'ORIGIN_DESTINATION_REQUIRED' using errcode = 'PT422';
  end if;
  -- Validate IANA timezone string
  perform now() at time zone v_tz;

  v_code := public._generate_join_code();

  insert into public.trips (
    name, start_date, end_date, currency, currency_exponent,
    timezone, join_code, budget_minor, created_by
  )
  values (
    btrim(p_name), p_start_date, p_end_date, upper(btrim(coalesce(p_currency, 'INR'))),
    coalesce(p_currency_exponent, 2), v_tz, v_code, p_budget_minor, v_uid
  )
  returning id into v_trip_id;

  -- Creator's joined_at defaults to start of trip Day 1 (or now() if already earlier)
  insert into public.trip_members (
    trip_id, user_id, display_name, role, joined_at, color, join_order
  )
  values (
    v_trip_id,
    v_uid,
    btrim(p_my_name),
    'admin',
    least(now(), ((p_start_date::text || ' 00:00:00')::timestamp at time zone v_tz)),
    public._pick_color(0),
    0
  )
  returning id into v_member_id;

  insert into public.stops (
    trip_id, position, name, place_label, lat, lng, notes, created_by
  )
  values (
    v_trip_id, 0, v_orig_name,
    nullif(btrim(coalesce(p_origin->>'place_label', '')), ''),
    (p_origin->>'lat')::double precision,
    (p_origin->>'lng')::double precision,
    nullif(btrim(coalesce(p_origin->>'notes', '')), ''),
    v_member_id
  );

  insert into public.stops (
    trip_id, position, name, place_label, lat, lng, leg_mode,
    leg_duration_minutes, leg_distance_km, notes, created_by
  )
  values (
    v_trip_id, 1, v_dest_name,
    nullif(btrim(coalesce(p_destination->>'place_label', '')), ''),
    (p_destination->>'lat')::double precision,
    (p_destination->>'lng')::double precision,
    coalesce(nullif(p_destination->>'leg_mode', '')::public.travel_mode, 'car'::public.travel_mode),
    (p_destination->>'leg_duration_minutes')::integer,
    (p_destination->>'leg_distance_km')::numeric(8, 1),
    nullif(btrim(coalesce(p_destination->>'notes', '')), ''),
    v_member_id
  );

  perform public._log_activity(
    v_trip_id, v_member_id, 'trip.created', 'trip', v_trip_id,
    jsonb_build_object('name', btrim(p_name), 'origin', v_orig_name, 'destination', v_dest_name)
  );

  return jsonb_build_object(
    'trip_id', v_trip_id,
    'join_code', v_code,
    'member_id', v_member_id
  );
end;
$$;

create or replace function public.get_trip_preview(p_join_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(coalesce(p_join_code, '')));
  v_trip public.trips;
  v_me   uuid;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'PT401';
  end if;

  select * into v_trip from public.trips where join_code = v_code;
  if not found then
    raise exception 'INVALID_JOIN_CODE' using errcode = 'PT404';
  end if;

  select id into v_me
  from public.trip_members
  where trip_id = v_trip.id and user_id = auth.uid();

  return jsonb_build_object(
    'trip_id', v_trip.id,
    'name', v_trip.name,
    'start_date', v_trip.start_date,
    'end_date', v_trip.end_date,
    'currency', v_trip.currency,
    'timezone', v_trip.timezone,
    'status', v_trip.status,
    'is_demo', v_trip.is_demo,
    'already_member_id', v_me,
    'route', coalesce((
      select jsonb_agg(s.name order by s.position)
      from public.stops s
      where s.trip_id = v_trip.id and s.deleted_at is null
    ), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'display_name', m.display_name,
          'role', m.role,
          'color', m.color,
          'avatar_url', m.avatar_url,
          'joined_at', m.joined_at,
          'left_at', m.left_at,
          'is_claimable', (m.user_id is null)
        )
        order by m.join_order, m.created_at
      )
      from public.trip_members m
      where m.trip_id = v_trip.id
    ), '[]'::jsonb)
  );
end;
$$;

drop function if exists public.join_trip(text, text, uuid);

create or replace function public.join_trip(
  p_join_code       text,
  p_display_name    text default null,
  p_claim_member_id uuid default null,
  p_joined_at       timestamptz default null,
  p_avatar_url      text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_code       text := upper(btrim(coalesce(p_join_code, '')));
  v_trip       public.trips;
  v_existing   public.trip_members;
  v_claimed    public.trip_members;
  v_new_member public.trip_members;
  v_next_order integer;
  v_name       text := btrim(coalesce(p_display_name, ''));
  v_joined_ts  timestamptz;
  v_join_day   date;
  v_avatar     text := nullif(btrim(coalesce(p_avatar_url, '')), '');
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'PT401';
  end if;

  select * into v_trip from public.trips where join_code = v_code for share;
  if not found then
    raise exception 'INVALID_JOIN_CODE' using errcode = 'PT404';
  end if;

  -- Idempotent return if already a member on this device
  select * into v_existing
  from public.trip_members
  where trip_id = v_trip.id and user_id = v_uid;
  if found then
    return jsonb_build_object(
      'trip_id', v_trip.id,
      'member_id', v_existing.id,
      'joined_at', v_existing.joined_at,
      'already_joined', true
    );
  end if;

  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423',
      detail = 'This trip has already been closed by the admin.';
  end if;

  -- Claim an existing unclaimed placeholder (preserves original joined_at!)
  if p_claim_member_id is not null then
    update public.trip_members
    set
      user_id    = v_uid,
      avatar_url = coalesce(v_avatar, avatar_url)
    where id = p_claim_member_id
      and trip_id = v_trip.id
      and user_id is null
    returning * into v_claimed;

    if not found then
      raise exception 'MEMBER_ALREADY_CLAIMED' using errcode = 'PT409',
        detail = 'That member spot has already been claimed on another device.';
    end if;

    perform public._log_activity(
      v_trip.id, v_claimed.id, 'member.claimed', 'member', v_claimed.id,
      jsonb_build_object('name', v_claimed.display_name)
    );

    return jsonb_build_object(
      'trip_id', v_trip.id,
      'member_id', v_claimed.id,
      'joined_at', v_claimed.joined_at,
      'claimed', true
    );
  end if;

  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    raise exception 'INVALID_NAME' using errcode = 'PT422',
      detail = 'Please enter a name between 1 and 40 characters.';
  end if;

  if exists (
    select 1 from public.trip_members
    where trip_id = v_trip.id and lower(btrim(display_name)) = lower(v_name)
  ) then
    raise exception 'DUPLICATE_MEMBER_NAME' using errcode = 'PT409',
      detail = format('Someone named "%s" is already in this trip. Claim their profile or add an initial.', v_name);
  end if;

  v_joined_ts := coalesce(p_joined_at, now());
  if p_joined_at is not null then
    v_join_day := (p_joined_at at time zone v_trip.timezone)::date;
    if v_join_day < v_trip.start_date then
      raise exception 'JOIN_DATE_BEFORE_TRIP' using errcode = 'PT422',
        detail = format('Join date (%s) cannot be before the trip start date (%s).', v_join_day, v_trip.start_date);
    end if;
    if v_join_day > v_trip.end_date then
      raise exception 'JOIN_DATE_AFTER_TRIP' using errcode = 'PT422',
        detail = format('Join date (%s) cannot be after the trip end date (%s).', v_join_day, v_trip.end_date);
    end if;
  end if;

  select coalesce(max(join_order) + 1, 0) into v_next_order
  from public.trip_members where trip_id = v_trip.id;

  insert into public.trip_members (
    trip_id, user_id, display_name, role, joined_at, color, avatar_url, join_order
  )
  values (
    v_trip.id, v_uid, v_name, 'member', v_joined_ts, public._pick_color(v_next_order), v_avatar, v_next_order
  )
  returning * into v_new_member;

  perform public._log_activity(
    v_trip.id, v_new_member.id, 'member.joined', 'member', v_new_member.id,
    jsonb_build_object(
      'name', v_new_member.display_name,
      'joined_at', v_new_member.joined_at,
      'custom_join_time', (p_joined_at is not null)
    )
  );

  return jsonb_build_object(
    'trip_id', v_trip.id,
    'member_id', v_new_member.id,
    'joined_at', v_new_member.joined_at,
    'claimed', false
  );
end;
$$;

-- SECURITY INVOKER so RLS is directly enforced on every underlying table read.
create or replace function public.get_trip_bundle(p_trip_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_me   uuid;
begin
  select * into v_trip from public.trips where id = p_trip_id;
  if not found then
    raise exception 'TRIP_NOT_FOUND' using errcode = 'PT404';
  end if;

  select id into v_me
  from public.trip_members
  where trip_id = p_trip_id and user_id = auth.uid();

  return jsonb_build_object(
    'trip', to_jsonb(v_trip),
    'me_member_id', v_me,
    'members', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'trip_id', m.trip_id,
          'display_name', m.display_name,
          'role', m.role,
          'joined_at', m.joined_at,
          'left_at', m.left_at,
          'color', m.color,
          'upi_id', m.upi_id,
          'avatar_url', m.avatar_url,
          'join_order', m.join_order,
          'is_claimed', (m.user_id is not null),
          'is_me', (m.user_id = auth.uid()),
          'version', m.version
        )
        order by m.join_order asc, m.created_at asc, m.id asc
      )
      from public.trip_members m
      where m.trip_id = p_trip_id
    ), '[]'::jsonb),
    'stops', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.position asc)
      from public.stops s
      where s.trip_id = p_trip_id and s.deleted_at is null
    ), '[]'::jsonb),
    'expenses', coalesce((
      select jsonb_agg(
        to_jsonb(e) || jsonb_build_object(
          'splits', coalesce((
            select jsonb_agg(to_jsonb(sp) order by sp.member_id)
            from public.expense_splits sp
            where sp.expense_id = e.id
          ), '[]'::jsonb)
        )
        order by e.occurred_on desc, e.created_at desc, e.id asc
      )
      from public.expenses e
      where e.trip_id = p_trip_id and e.deleted_at is null
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.paid_on desc, p.created_at desc)
      from public.payments p
      where p.trip_id = p_trip_id and p.deleted_at is null
    ), '[]'::jsonb),
    'activity', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.created_at desc, a.id desc)
      from (
        select * from public.activity_log
        where trip_id = p_trip_id
        order by created_at desc, id desc
        limit 50
      ) a
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.update_trip(
  p_trip_id          uuid,
  p_patch            jsonb,
  p_expected_version integer
)
returns public.trips
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   public.trip_members;
  v_row  public.trips;
  v_tz   text;
begin
  v_me := public._require_admin(p_trip_id);
  if p_patch ? 'timezone' then
    v_tz := btrim(p_patch->>'timezone');
    perform now() at time zone v_tz;
  end if;

  update public.trips t
  set
    name         = case when p_patch ? 'name' then btrim(p_patch->>'name') else t.name end,
    start_date   = case when p_patch ? 'start_date' then (p_patch->>'start_date')::date else t.start_date end,
    end_date     = case when p_patch ? 'end_date' then (p_patch->>'end_date')::date else t.end_date end,
    timezone     = coalesce(v_tz, t.timezone),
    budget_minor = case
      when p_patch ? 'budget_minor' then nullif(p_patch->>'budget_minor', '')::bigint
      else t.budget_minor
    end
  where t.id = p_trip_id
    and t.version = p_expected_version
  returning * into v_row;

  if not found then
    raise exception 'VERSION_CONFLICT' using errcode = 'PT409',
      detail = coalesce((select to_jsonb(x) from public.trips x where x.id = p_trip_id)::text, '{}');
  end if;

  perform public._log_activity(p_trip_id, v_me.id, 'trip.updated', 'trip', p_trip_id, p_patch);
  return v_row;
end;
$$;

create or replace function public.close_trip(p_trip_id uuid)
returns public.trips
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  public.trip_members;
  v_row public.trips;
begin
  v_me := public._require_admin(p_trip_id);
  update public.trips
  set status = 'closed', closed_at = coalesce(closed_at, now()), closed_by = v_me.id
  where id = p_trip_id
  returning * into v_row;

  perform public._log_activity(p_trip_id, v_me.id, 'trip.closed', 'trip', p_trip_id, '{}'::jsonb);
  return v_row;
end;
$$;

create or replace function public.reopen_trip(p_trip_id uuid)
returns public.trips
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  public.trip_members;
  v_row public.trips;
begin
  v_me := public._require_admin(p_trip_id);
  update public.trips
  set status = 'active', closed_at = null, closed_by = null
  where id = p_trip_id
  returning * into v_row;

  perform public._log_activity(p_trip_id, v_me.id, 'trip.reopened', 'trip', p_trip_id, '{}'::jsonb);
  return v_row;
end;
$$;

create or replace function public.regenerate_join_code(p_trip_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   public.trip_members;
  v_code text;
begin
  v_me   := public._require_admin(p_trip_id);
  v_code := public._generate_join_code();
  update public.trips set join_code = v_code where id = p_trip_id;
  perform public._log_activity(p_trip_id, v_me.id, 'trip.code_regenerated', 'trip', p_trip_id, '{}'::jsonb);
  return v_code;
end;
$$;

create or replace function public.add_member(
  p_trip_id      uuid,
  p_display_name text,
  p_joined_at    timestamptz default null
)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me         public.trip_members;
  v_trip       public.trips;
  v_next_order integer;
  v_row        public.trip_members;
  v_name       text := btrim(coalesce(p_display_name, ''));
begin
  v_me := public._require_admin(p_trip_id);
  select * into v_trip from public.trips where id = p_trip_id for share;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  if exists (
    select 1 from public.trip_members
    where trip_id = p_trip_id and lower(btrim(display_name)) = lower(v_name)
  ) then
    raise exception 'DUPLICATE_MEMBER_NAME' using errcode = 'PT409';
  end if;

  select coalesce(max(join_order) + 1, 0) into v_next_order
  from public.trip_members where trip_id = p_trip_id;

  insert into public.trip_members (
    trip_id, user_id, display_name, role, joined_at, color, join_order
  )
  values (
    p_trip_id, null, v_name, 'member', coalesce(p_joined_at, now()),
    public._pick_color(v_next_order), v_next_order
  )
  returning * into v_row;

  perform public._log_activity(
    p_trip_id, v_me.id, 'member.added', 'member', v_row.id,
    jsonb_build_object('name', v_row.display_name, 'joined_at', v_row.joined_at)
  );
  return v_row;
end;
$$;

create or replace function public.update_member(
  p_member_id        uuid,
  p_patch            jsonb,
  p_expected_version integer
)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target      public.trip_members;
  v_me          public.trip_members;
  v_row         public.trip_members;
  v_admin_count integer;
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'PT404';
  end if;

  v_me := public._require_member(v_target.trip_id);
  if v_me.role <> 'admin' and v_me.id <> v_target.id then
    raise exception 'ADMIN_REQUIRED' using errcode = 'PT403';
  end if;

  if v_me.role <> 'admin' and (p_patch ? 'role' or p_patch ? 'joined_at' or p_patch ? 'left_at') then
    raise exception 'ADMIN_REQUIRED' using errcode = 'PT403';
  end if;

  -- Prevent demoting the last active admin
  if (p_patch ? 'role') and (p_patch->>'role')::public.member_role <> 'admin' and v_target.role = 'admin' then
    select count(*) into v_admin_count
    from public.trip_members
    where trip_id = v_target.trip_id and role = 'admin';
    if v_admin_count <= 1 then
      raise exception 'LAST_ADMIN' using errcode = 'PT422',
        detail = 'Promote another member to Admin before stepping down.';
    end if;
  end if;

  update public.trip_members m
  set
    display_name = case when p_patch ? 'display_name' then btrim(p_patch->>'display_name') else m.display_name end,
    role         = case when p_patch ? 'role' then (p_patch->>'role')::public.member_role else m.role end,
    joined_at    = case when p_patch ? 'joined_at' then (p_patch->>'joined_at')::timestamptz else m.joined_at end,
    left_at      = case
      when p_patch ? 'left_at' then nullif(p_patch->>'left_at', '')::timestamptz
      else m.left_at
    end,
    upi_id       = case
      when p_patch ? 'upi_id' then nullif(btrim(p_patch->>'upi_id'), '')
      else m.upi_id
    end,
    avatar_url   = case
      when p_patch ? 'avatar_url' then nullif(btrim(p_patch->>'avatar_url'), '')
      else m.avatar_url
    end,
    color        = case when p_patch ? 'color' then p_patch->>'color' else m.color end
  where m.id = p_member_id
    and m.version = p_expected_version
  returning * into v_row;

  if not found then
    raise exception 'VERSION_CONFLICT' using errcode = 'PT409',
      detail = coalesce((select to_jsonb(x) from public.trip_members x where x.id = p_member_id)::text, '{}');
  end if;

  perform public._log_activity(
    v_target.trip_id, v_me.id, 'member.updated', 'member', v_row.id,
    jsonb_build_object(
      'name', v_row.display_name,
      'patch', case
        when p_patch ? 'avatar_url' then (p_patch - 'avatar_url') || jsonb_build_object('avatar_changed', true)
        else p_patch
      end
    )
  );
  return v_row;
end;
$$;

create or replace function public.mark_member_left(
  p_member_id uuid,
  p_left_at   timestamptz default now()
)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.trip_members;
  v_me     public.trip_members;
  v_row    public.trip_members;
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_admin(v_target.trip_id);

  update public.trip_members
  set left_at = coalesce(p_left_at, now())
  where id = p_member_id
  returning * into v_row;

  perform public._log_activity(
    v_target.trip_id, v_me.id, 'member.left', 'member', v_row.id,
    jsonb_build_object('name', v_row.display_name, 'left_at', v_row.left_at)
  );
  return v_row;
end;
$$;

create or replace function public.mark_member_returned(p_member_id uuid)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.trip_members;
  v_me     public.trip_members;
  v_row    public.trip_members;
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_admin(v_target.trip_id);

  update public.trip_members
  set left_at = null
  where id = p_member_id
  returning * into v_row;

  perform public._log_activity(
    v_target.trip_id, v_me.id, 'member.returned', 'member', v_row.id,
    jsonb_build_object('name', v_row.display_name)
  );
  return v_row;
end;
$$;

create or replace function public.unlink_member_device(p_member_id uuid)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.trip_members;
  v_me     public.trip_members;
  v_row    public.trip_members;
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_admin(v_target.trip_id);
  if v_me.id = v_target.id then
    raise exception 'CANNOT_UNLINK_SELF' using errcode = 'PT422';
  end if;

  update public.trip_members
  set user_id = null
  where id = p_member_id
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.demo_switch_identity(p_member_id uuid)
returns public.trip_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.trip_members;
  v_trip   public.trips;
  v_row    public.trip_members;
begin
  select * into v_target from public.trip_members where id = p_member_id;
  if not found then
    raise exception 'MEMBER_NOT_FOUND' using errcode = 'PT404';
  end if;
  select * into v_trip from public.trips where id = v_target.trip_id for update;
  if not v_trip.is_demo then
    raise exception 'DEMO_ONLY' using errcode = 'PT403';
  end if;
  perform public._require_member(v_trip.id);

  if v_target.user_id is not null and v_target.user_id <> auth.uid() then
    raise exception 'MEMBER_ACTIVE_IN_ANOTHER_BROWSER' using errcode = 'PT409',
      detail = 'That demo persona is currently open in another browser session.';
  end if;

  update public.trip_members
  set user_id = null
  where trip_id = v_trip.id and user_id = auth.uid();

  update public.trip_members
  set user_id = auth.uid()
  where id = p_member_id and trip_id = v_trip.id
  returning * into v_row;

  return v_row;
end;
$$;

-- ============================================================================
-- 7. PUBLIC RPCs — MULTI-STOP ROUTE PLANNING
-- ============================================================================

create or replace function public._check_stop_dates(
  p_trip      public.trips,
  p_arrive_at timestamptz,
  p_depart_at timestamptz
)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_arr_day date;
  v_dep_day date;
begin
  if p_arrive_at is not null and p_depart_at is not null and p_depart_at < p_arrive_at then
    raise exception 'INVALID_STOP_TIMES' using errcode = 'PT422',
      detail = 'Departure time cannot be earlier than arrival time.';
  end if;

  if p_arrive_at is not null then
    v_arr_day := (p_arrive_at at time zone p_trip.timezone)::date;
    if v_arr_day < p_trip.start_date or v_arr_day > p_trip.end_date then
      raise exception 'STOP_DATE_OUT_OF_RANGE' using errcode = 'PT422',
        detail = format('Stop arrival date (%s) must be within your trip dates (%s to %s).', v_arr_day, p_trip.start_date, p_trip.end_date);
    end if;
  end if;

  if p_depart_at is not null then
    v_dep_day := (p_depart_at at time zone p_trip.timezone)::date;
    if v_dep_day < p_trip.start_date or v_dep_day > p_trip.end_date then
      raise exception 'STOP_DATE_OUT_OF_RANGE' using errcode = 'PT422',
        detail = format('Stop departure date (%s) must be within your trip dates (%s to %s).', v_dep_day, p_trip.start_date, p_trip.end_date);
    end if;
  end if;
end;
$$;

create or replace function public.add_stop(
  p_trip_id       uuid,
  p_after_stop_id uuid default null,
  p_stop          jsonb default '{}'::jsonb
)
returns public.stops
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me            public.trip_members;
  v_trip          public.trips;
  v_ids           uuid[];
  v_idx           integer;
  v_new_id        uuid := coalesce(nullif(p_stop->>'id', '')::uuid, gen_random_uuid());
  v_inherited_leg public.travel_mode;
  v_row           public.stops;
begin
  v_me := public._require_member(p_trip_id);
  select * into v_trip from public.trips where id = p_trip_id for update;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  perform public._check_stop_dates(
    v_trip,
    nullif(p_stop->>'arrive_at', '')::timestamptz,
    nullif(p_stop->>'depart_at', '')::timestamptz
  );

  -- Idempotency if client retried
  select * into v_row from public.stops where id = v_new_id and trip_id = p_trip_id;
  if found then
    return v_row;
  end if;

  select coalesce(array_agg(id order by position asc), array[]::uuid[]) into v_ids
  from public.stops
  where trip_id = p_trip_id and deleted_at is null;

  if p_after_stop_id is null then
    v_idx := 0;
  else
    v_idx := array_position(v_ids, p_after_stop_id);
    if v_idx is null then
      raise exception 'ANCHOR_NOT_FOUND' using errcode = 'PT409',
        detail = 'The reference stop was modified by someone else. Refreshing route.';
    end if;
  end if;

  -- Inherit leg_mode of the stop currently right after the insertion point (splits that journey cleanly)
  if v_idx < coalesce(array_length(v_ids, 1), 0) then
    select leg_mode into v_inherited_leg from public.stops where id = v_ids[v_idx + 1];
  end if;

  -- Shift trailing stops by +1 (deferred unique constraint allows single UPDATE)
  update public.stops
  set position = position + 1
  where trip_id = p_trip_id
    and deleted_at is null
    and position >= v_idx;

  insert into public.stops (
    id, trip_id, position, name, place_label, lat, lng,
    arrive_at, depart_at, stay_minutes, notes,
    leg_mode, leg_notes, leg_duration_minutes, leg_distance_km,
    created_by
  )
  values (
    v_new_id,
    p_trip_id,
    v_idx,
    btrim(p_stop->>'name'),
    nullif(btrim(coalesce(p_stop->>'place_label', '')), ''),
    nullif(p_stop->>'lat', '')::double precision,
    nullif(p_stop->>'lng', '')::double precision,
    nullif(p_stop->>'arrive_at', '')::timestamptz,
    nullif(p_stop->>'depart_at', '')::timestamptz,
    nullif(p_stop->>'stay_minutes', '')::integer,
    nullif(btrim(coalesce(p_stop->>'notes', '')), ''),
    case
      when v_idx = 0 then null
      else coalesce(nullif(p_stop->>'leg_mode', '')::public.travel_mode, v_inherited_leg, 'car'::public.travel_mode)
    end,
    nullif(btrim(coalesce(p_stop->>'leg_notes', '')), ''),
    nullif(p_stop->>'leg_duration_minutes', '')::integer,
    nullif(p_stop->>'leg_distance_km', '')::numeric(8, 1),
    v_me.id
  );

  perform public._normalize_route(p_trip_id);
  select * into v_row from public.stops where id = v_new_id;

  perform public._log_activity(
    p_trip_id, v_me.id, 'stop.inserted', 'stop', v_row.id,
    jsonb_build_object('name', v_row.name, 'position', v_row.position, 'leg_mode', v_row.leg_mode)
  );
  return v_row;
end;
$$;

create or replace function public.update_stop(
  p_stop_id          uuid,
  p_patch            jsonb,
  p_expected_version integer
)
returns public.stops
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.stops;
  v_trip   public.trips;
  v_me     public.trip_members;
  v_row    public.stops;
begin
  select * into v_target from public.stops where id = p_stop_id and deleted_at is null;
  if not found then
    raise exception 'STOP_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_member(v_target.trip_id);
  select * into v_trip from public.trips where id = v_target.trip_id for share;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  update public.stops s
  set
    name                 = case when p_patch ? 'name' then btrim(p_patch->>'name') else s.name end,
    place_label          = case when p_patch ? 'place_label' then nullif(btrim(p_patch->>'place_label'), '') else s.place_label end,
    lat                  = case when p_patch ? 'lat' then nullif(p_patch->>'lat', '')::double precision else s.lat end,
    lng                  = case when p_patch ? 'lng' then nullif(p_patch->>'lng', '')::double precision else s.lng end,
    arrive_at            = case when p_patch ? 'arrive_at' then nullif(p_patch->>'arrive_at', '')::timestamptz else s.arrive_at end,
    depart_at            = case when p_patch ? 'depart_at' then nullif(p_patch->>'depart_at', '')::timestamptz else s.depart_at end,
    stay_minutes         = case when p_patch ? 'stay_minutes' then nullif(p_patch->>'stay_minutes', '')::integer else s.stay_minutes end,
    notes                = case when p_patch ? 'notes' then nullif(btrim(p_patch->>'notes'), '') else s.notes end,
    leg_mode             = case
      when s.position = 0 then null
      when p_patch ? 'leg_mode' then coalesce(nullif(p_patch->>'leg_mode', '')::public.travel_mode, s.leg_mode)
      else s.leg_mode
    end,
    leg_notes            = case
      when s.position = 0 then null
      when p_patch ? 'leg_notes' then nullif(btrim(p_patch->>'leg_notes'), '')
      else s.leg_notes
    end,
    leg_duration_minutes = case
      when s.position = 0 then null
      when p_patch ? 'leg_duration_minutes' then nullif(p_patch->>'leg_duration_minutes', '')::integer
      else s.leg_duration_minutes
    end,
    leg_distance_km      = case
      when s.position = 0 then null
      when p_patch ? 'leg_distance_km' then nullif(p_patch->>'leg_distance_km', '')::numeric(8, 1)
      else s.leg_distance_km
    end,
    updated_by           = v_me.id
  where s.id = p_stop_id
    and s.deleted_at is null
    and s.version = p_expected_version
  returning * into v_row;

  if not found then
    raise exception 'VERSION_CONFLICT' using errcode = 'PT409',
      detail = coalesce((select to_jsonb(x) from public.stops x where x.id = p_stop_id)::text, '{}');
  end if;

  perform public._check_stop_dates(v_trip, v_row.arrive_at, v_row.depart_at);

  perform public._log_activity(
    v_row.trip_id, v_me.id,
    case when p_patch ? 'leg_mode' then 'stop.mode_changed' else 'stop.updated' end,
    'stop', v_row.id,
    jsonb_build_object('name', v_row.name, 'leg_mode', v_row.leg_mode)
  );
  return v_row;
end;
$$;

create or replace function public.move_stop(
  p_stop_id       uuid,
  p_after_stop_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.stops;
  v_trip   public.trips;
  v_me     public.trip_members;
  v_ids    uuid[];
  v_idx    integer;
begin
  select * into v_target from public.stops where id = p_stop_id and deleted_at is null;
  if not found then
    raise exception 'STOP_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_member(v_target.trip_id);
  select * into v_trip from public.trips where id = v_target.trip_id for update;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  if p_after_stop_id = p_stop_id then
    return;
  end if;

  select coalesce(array_agg(id order by position asc), array[]::uuid[]) into v_ids
  from public.stops
  where trip_id = v_target.trip_id
    and deleted_at is null
    and id <> p_stop_id;

  v_idx := case
    when p_after_stop_id is null then 0
    else array_position(v_ids, p_after_stop_id)
  end;

  if v_idx is null then
    raise exception 'ANCHOR_NOT_FOUND' using errcode = 'PT409';
  end if;

  v_ids := v_ids[1:v_idx] || p_stop_id || v_ids[v_idx + 1:];

  update public.stops s
  set position = n.ord - 1, updated_by = v_me.id
  from unnest(v_ids) with ordinality as n(id, ord)
  where s.id = n.id
    and s.position is distinct from (n.ord - 1);

  perform public._normalize_route(v_target.trip_id);

  perform public._log_activity(
    v_target.trip_id, v_me.id, 'stop.moved', 'stop', v_target.id,
    jsonb_build_object('name', v_target.name)
  );
end;
$$;

create or replace function public.delete_stop(p_stop_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target     public.stops;
  v_trip       public.trips;
  v_me         public.trip_members;
  v_live_count integer;
begin
  select * into v_target from public.stops where id = p_stop_id and deleted_at is null;
  if not found then
    return;
  end if;
  v_me := public._require_member(v_target.trip_id);
  select * into v_trip from public.trips where id = v_target.trip_id for update;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  select count(*) into v_live_count
  from public.stops where trip_id = v_target.trip_id and deleted_at is null;
  if v_live_count <= 2 then
    raise exception 'MIN_TWO_STOPS' using errcode = 'PT422',
      detail = 'A route must keep at least an origin and a destination.';
  end if;

  update public.stops
  set deleted_at = now(), position = null, updated_by = v_me.id
  where id = p_stop_id;

  perform public._normalize_route(v_target.trip_id);

  perform public._log_activity(
    v_target.trip_id, v_me.id, 'stop.deleted', 'stop', v_target.id,
    jsonb_build_object('name', v_target.name)
  );
end;
$$;

create or replace function public.restore_stop(p_stop_id uuid)
returns public.stops
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target  public.stops;
  v_trip    public.trips;
  v_me      public.trip_members;
  v_end_pos integer;
  v_row     public.stops;
begin
  select * into v_target from public.stops where id = p_stop_id and deleted_at is not null;
  if not found then
    raise exception 'STOP_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_member(v_target.trip_id);
  select * into v_trip from public.trips where id = v_target.trip_id for update;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  select coalesce(max(position) + 1, 0) into v_end_pos
  from public.stops where trip_id = v_target.trip_id and deleted_at is null;

  update public.stops
  set deleted_at = null, position = v_end_pos, leg_mode = coalesce(leg_mode, 'car'::public.travel_mode), updated_by = v_me.id
  where id = p_stop_id;

  perform public._normalize_route(v_target.trip_id);
  select * into v_row from public.stops where id = p_stop_id;
  return v_row;
end;
$$;

-- ============================================================================
-- 8. PUBLIC RPCs — EXPENSES & SETTLE-UP PAYMENTS
-- ============================================================================

create or replace function public.save_expense(
  p_trip_id          uuid,
  p_expense          jsonb,
  p_splits           jsonb default '[]'::jsonb,
  p_expected_version integer default null
)
returns public.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_me   public.trip_members;
  v_row  public.expenses;
  v_id   uuid := coalesce(nullif(p_expense->>'id', '')::uuid, gen_random_uuid());
begin
  select * into v_trip from public.trips where id = p_trip_id for share;
  if not found then
    raise exception 'TRIP_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_member(p_trip_id);
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423',
      detail = 'This trip is closed. Reopen it to add or edit expenses.';
  end if;

  if v_me.role <> 'admin' and exists (
    select 1
    from jsonb_array_elements(coalesce(p_splits, '[]'::jsonb)) s
    where coalesce((s->>'include_override')::boolean, false)
  ) then
    raise exception 'OVERRIDE_REQUIRES_ADMIN' using errcode = 'PT403',
      detail = 'Only a Trip Admin can include someone outside their join/leave dates.';
  end if;

  if p_expected_version is null then
    insert into public.expenses (
      id, trip_id, title, amount_minor, category, occurred_on, occurred_at,
      paid_by, split_type, split_scope, is_fixed, stop_id, notes, created_by
    )
    values (
      v_id,
      p_trip_id,
      btrim(p_expense->>'title'),
      (p_expense->>'amount_minor')::bigint,
      coalesce(nullif(p_expense->>'category', '')::public.expense_category, 'other'::public.expense_category),
      (p_expense->>'occurred_on')::date,
      nullif(p_expense->>'occurred_at', '')::timestamptz,
      (p_expense->>'paid_by')::uuid,
      coalesce(nullif(p_expense->>'split_type', '')::public.split_type, 'equal'::public.split_type),
      coalesce(nullif(p_expense->>'split_scope', '')::public.split_scope, 'everyone'::public.split_scope),
      coalesce((p_expense->>'is_fixed')::boolean, false),
      nullif(p_expense->>'stop_id', '')::uuid,
      nullif(btrim(coalesce(p_expense->>'notes', '')), ''),
      v_me.id
    )
    on conflict (id) do nothing
    returning * into v_row;

    -- Idempotent retry of already-saved request
    if v_row.id is null then
      select * into v_row from public.expenses where id = v_id and trip_id = p_trip_id;
      if not found then
        raise exception 'EXPENSE_ID_COLLISION' using errcode = 'PT409';
      end if;
      return v_row;
    end if;
  else
    update public.expenses e
    set
      title        = btrim(p_expense->>'title'),
      amount_minor = (p_expense->>'amount_minor')::bigint,
      category     = coalesce(nullif(p_expense->>'category', '')::public.expense_category, e.category),
      occurred_on  = (p_expense->>'occurred_on')::date,
      occurred_at  = nullif(p_expense->>'occurred_at', '')::timestamptz,
      paid_by      = (p_expense->>'paid_by')::uuid,
      split_type   = coalesce(nullif(p_expense->>'split_type', '')::public.split_type, e.split_type),
      split_scope  = coalesce(nullif(p_expense->>'split_scope', '')::public.split_scope, e.split_scope),
      is_fixed     = coalesce((p_expense->>'is_fixed')::boolean, e.is_fixed),
      stop_id      = nullif(p_expense->>'stop_id', '')::uuid,
      notes        = nullif(btrim(coalesce(p_expense->>'notes', '')), ''),
      updated_by   = v_me.id
    where e.id = v_id
      and e.trip_id = p_trip_id
      and e.deleted_at is null
      and e.version = p_expected_version
      and (v_me.role = 'admin' or v_me.id in (e.created_by, e.paid_by))
    returning * into v_row;

    if not found then
      if not exists (
        select 1 from public.expenses e
        where e.id = v_id and e.trip_id = p_trip_id and e.deleted_at is null
          and (v_me.role = 'admin' or v_me.id in (e.created_by, e.paid_by))
      ) then
        raise exception 'CANNOT_EDIT_EXPENSE' using errcode = 'PT403',
          detail = 'Only the payer, the creator, or a Trip Admin can edit this expense.';
      end if;
      raise exception 'VERSION_CONFLICT' using errcode = 'PT409',
        detail = coalesce((
          select (to_jsonb(e) || jsonb_build_object(
            'splits', coalesce((select jsonb_agg(to_jsonb(sp)) from public.expense_splits sp where sp.expense_id = e.id), '[]'::jsonb)
          ))::text
          from public.expenses e where e.id = v_id
        ), '{}');
    end if;

    delete from public.expense_splits where expense_id = v_id;
  end if;

  insert into public.expense_splits (expense_id, trip_id, member_id, value, include_override)
  select
    v_id,
    p_trip_id,
    s.member_id,
    s.value,
    coalesce(s.include_override, false)
  from jsonb_to_recordset(coalesce(p_splits, '[]'::jsonb))
    as s(member_id uuid, value bigint, include_override boolean);

  perform public._validate_expense(v_id);

  perform public._log_activity(
    p_trip_id, v_me.id,
    case when p_expected_version is null then 'expense.created' else 'expense.updated' end,
    'expense', v_row.id,
    jsonb_build_object('title', v_row.title, 'amount_minor', v_row.amount_minor)
  );
  return v_row;
end;
$$;

create or replace function public.delete_expense(
  p_expense_id       uuid,
  p_expected_version integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.expenses;
  v_trip   public.trips;
  v_me     public.trip_members;
  v_row    public.expenses;
begin
  select * into v_target from public.expenses where id = p_expense_id and deleted_at is null;
  if not found then
    return;
  end if;
  v_me := public._require_member(v_target.trip_id);
  select * into v_trip from public.trips where id = v_target.trip_id for share;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  if v_me.role <> 'admin' and v_me.id not in (v_target.created_by, v_target.paid_by) then
    raise exception 'CANNOT_DELETE_EXPENSE' using errcode = 'PT403';
  end if;

  update public.expenses
  set deleted_at = now(), updated_by = v_me.id
  where id = p_expense_id
    and (p_expected_version is null or version = p_expected_version)
  returning * into v_row;

  if not found then
    raise exception 'VERSION_CONFLICT' using errcode = 'PT409';
  end if;

  perform public._log_activity(
    v_target.trip_id, v_me.id, 'expense.deleted', 'expense', v_target.id,
    jsonb_build_object('title', v_target.title, 'amount_minor', v_target.amount_minor)
  );
end;
$$;

create or replace function public.restore_expense(p_expense_id uuid)
returns public.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.expenses;
  v_trip   public.trips;
  v_me     public.trip_members;
  v_row    public.expenses;
begin
  select * into v_target from public.expenses where id = p_expense_id and deleted_at is not null;
  if not found then
    raise exception 'EXPENSE_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_member(v_target.trip_id);
  select * into v_trip from public.trips where id = v_target.trip_id for share;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  update public.expenses
  set deleted_at = null, updated_by = v_me.id
  where id = p_expense_id
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.record_payment(
  p_trip_id uuid,
  p_payment jsonb
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_me   public.trip_members;
  v_id   uuid := coalesce(nullif(p_payment->>'id', '')::uuid, gen_random_uuid());
  v_row  public.payments;
begin
  select * into v_trip from public.trips where id = p_trip_id for share;
  if not found then
    raise exception 'TRIP_NOT_FOUND' using errcode = 'PT404';
  end if;
  v_me := public._require_member(p_trip_id);
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  insert into public.payments (
    id, trip_id, from_member, to_member, amount_minor, paid_on, method, note, created_by
  )
  values (
    v_id,
    p_trip_id,
    (p_payment->>'from_member')::uuid,
    (p_payment->>'to_member')::uuid,
    (p_payment->>'amount_minor')::bigint,
    coalesce(nullif(p_payment->>'paid_on', '')::date, (now() at time zone v_trip.timezone)::date),
    coalesce(nullif(p_payment->>'method', '')::public.payment_method, 'upi'::public.payment_method),
    nullif(btrim(coalesce(p_payment->>'note', '')), ''),
    v_me.id
  )
  on conflict (id) do nothing
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.payments where id = v_id and trip_id = p_trip_id;
    return v_row;
  end if;

  perform public._log_activity(
    p_trip_id, v_me.id, 'payment.recorded', 'payment', v_row.id,
    jsonb_build_object('from_member', v_row.from_member, 'to_member', v_row.to_member, 'amount_minor', v_row.amount_minor)
  );
  return v_row;
end;
$$;

create or replace function public.delete_payment(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.payments;
  v_trip   public.trips;
  v_me     public.trip_members;
begin
  select * into v_target from public.payments where id = p_payment_id and deleted_at is null;
  if not found then
    return;
  end if;
  v_me := public._require_member(v_target.trip_id);
  select * into v_trip from public.trips where id = v_target.trip_id for share;
  if v_trip.status = 'closed' then
    raise exception 'TRIP_CLOSED' using errcode = 'PT423';
  end if;

  update public.payments set deleted_at = now() where id = p_payment_id;
  perform public._log_activity(v_target.trip_id, v_me.id, 'payment.deleted', 'payment', v_target.id, '{}'::jsonb);
end;
$$;

-- ============================================================================
-- 9. PUBLIC RPC — 1-CLICK RAJASTHAN DEMO TRIP SEEDER
--
-- Modes:
--   'guided'    -> Pre-Day-3 state (Delhi -> Jaipur -> Pushkar -> Udaipur,
--                  Aman/Riya/Karan, Hotel ₹9,000 + Dinner ₹2,400) so judges can
--                  insert Ajmer, join as Neha on Day 4 (today!), add the Day-4
--                  scooter, and close the trip themselves.
--   'completed' -> Full Day-6 state with Ajmer inserted, Neha joined on Day 4,
--                  Day-4 scooter rental ₹1,200, and trip closed so judges can
--                  immediately inspect charts, settlement, and exports.
-- ============================================================================

create or replace function public.seed_demo_trip(
  p_mode    text default 'guided',
  p_my_name text default 'Aman'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_mode      text := case when p_mode = 'completed' then 'completed' else 'guided' end;
  v_tz        constant text := 'Asia/Kolkata';
  v_today     date := (now() at time zone v_tz)::date;
  v_day1      date := v_today - 3;  -- Makes today = Day 4 in IST!
  v_day6      date := v_day1 + 5;
  v_day1_ts   timestamptz := ((v_day1::text || ' 08:00:00')::timestamp at time zone v_tz);
  v_day4_ts   timestamptz := ((v_today::text || ' 11:00:00')::timestamp at time zone v_tz);
  v_code      text;
  v_trip_id   uuid;
  v_aman_id   uuid;
  v_riya_id   uuid;
  v_karan_id  uuid;
  v_neha_id   uuid;
  v_delhi_id  uuid;
  v_jaipur_id uuid;
  v_ajmer_id  uuid;
  v_pushkar_id uuid;
  v_udaipur_id uuid;
  v_hotel_id  uuid;
  v_dinner_id uuid;
  v_scooter_id uuid;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'PT401';
  end if;

  perform set_config('tripsplit.seeding', 'on', true);
  v_code := public._generate_join_code();

  insert into public.trips (
    name, start_date, end_date, currency, currency_exponent,
    timezone, join_code, status, closed_at, budget_minor, is_demo, demo_mode, created_by
  )
  values (
    'Rajasthan Trip',
    v_day1,
    v_day6,
    'INR',
    2,
    v_tz,
    v_code,
    case when v_mode = 'completed' then 'closed'::public.trip_status else 'active'::public.trip_status end,
    case when v_mode = 'completed' then now() else null end,
    2500000, -- ₹25,000 sample group budget
    true,
    v_mode,
    v_uid
  )
  returning id into v_trip_id;

  -- Core Day-1 Members
  insert into public.trip_members (trip_id, user_id, display_name, role, joined_at, color, upi_id, join_order)
  values (v_trip_id, v_uid, coalesce(nullif(btrim(p_my_name), ''), 'Aman'), 'admin', v_day1_ts, '#4F46E5', 'aman@upi', 0)
  returning id into v_aman_id;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_at, color, upi_id, join_order)
  values (v_trip_id, null, 'Riya', 'member', v_day1_ts, '#0D9488', 'riya@upi', 1)
  returning id into v_riya_id;

  insert into public.trip_members (trip_id, user_id, display_name, role, joined_at, color, upi_id, join_order)
  values (v_trip_id, null, 'Karan', 'member', v_day1_ts, '#EA580C', 'karan@upi', 2)
  returning id into v_karan_id;

  -- Stops
  insert into public.stops (trip_id, position, name, place_label, lat, lng, notes, created_by)
  values (v_trip_id, 0, 'Delhi', 'New Delhi, Delhi, India', 28.6139, 77.2090, 'Morning departure from New Delhi Railway Station', v_aman_id)
  returning id into v_delhi_id;

  insert into public.stops (trip_id, position, name, place_label, lat, lng, leg_mode, leg_duration_minutes, leg_distance_km, stay_minutes, notes, created_by)
  values (v_trip_id, 1, 'Jaipur', 'Jaipur, Rajasthan, India', 26.9124, 75.7873, 'train', 270, 288.0, 2880, 'Amer Fort, Hawa Mahal & old city bazaars', v_aman_id)
  returning id into v_jaipur_id;

  if v_mode = 'completed' then
    insert into public.stops (trip_id, position, name, place_label, lat, lng, leg_mode, leg_duration_minutes, leg_distance_km, stay_minutes, notes, created_by)
    values (v_trip_id, 2, 'Ajmer', 'Ajmer, Rajasthan, India', 26.4499, 74.6399, 'car', 160, 135.0, 360, 'Added mid-trip on Day 3 between Jaipur and Pushkar', v_aman_id)
    returning id into v_ajmer_id;

    insert into public.stops (trip_id, position, name, place_label, lat, lng, leg_mode, leg_duration_minutes, leg_distance_km, stay_minutes, notes, created_by)
    values (v_trip_id, 3, 'Pushkar', 'Pushkar, Rajasthan, India', 26.4897, 74.5511, 'car', 30, 15.0, 1440, 'Pushkar Lake sunset & local cafes', v_aman_id)
    returning id into v_pushkar_id;

    insert into public.stops (trip_id, position, name, place_label, lat, lng, leg_mode, leg_duration_minutes, leg_distance_km, stay_minutes, notes, created_by)
    values (v_trip_id, 4, 'Udaipur', 'Udaipur, Rajasthan, India', 24.5854, 73.7125, 'bus', 340, 278.0, 2880, 'Lake Pichola & City Palace', v_aman_id)
    returning id into v_udaipur_id;
  else
    insert into public.stops (trip_id, position, name, place_label, lat, lng, leg_mode, leg_duration_minutes, leg_distance_km, stay_minutes, notes, created_by)
    values (v_trip_id, 2, 'Pushkar', 'Pushkar, Rajasthan, India', 26.4897, 74.5511, 'car', 180, 146.0, 1440, 'Pushkar Lake sunset & local cafes', v_aman_id)
    returning id into v_pushkar_id;

    insert into public.stops (trip_id, position, name, place_label, lat, lng, leg_mode, leg_duration_minutes, leg_distance_km, stay_minutes, notes, created_by)
    values (v_trip_id, 3, 'Udaipur', 'Udaipur, Rajasthan, India', 24.5854, 73.7125, 'bus', 340, 278.0, 2880, 'Lake Pichola & City Palace', v_aman_id)
    returning id into v_udaipur_id;
  end if;

  -- Expense 1: Jaipur Hotel Booking (₹9,000 fixed cost shared by Aman, Riya, Karan)
  insert into public.expenses (
    trip_id, title, amount_minor, category, occurred_on,
    paid_by, split_type, split_scope, is_fixed, stop_id, notes, created_by
  )
  values (
    v_trip_id, 'Jaipur Hotel Booking', 900000, 'stay', v_day1,
    v_aman_id, 'equal', 'selected', true, v_jaipur_id,
    'Up-front 2-night stay booked in advance for Aman, Riya & Karan', v_aman_id
  )
  returning id into v_hotel_id;

  insert into public.expense_splits (expense_id, trip_id, member_id, value, include_override)
  values
    (v_hotel_id, v_trip_id, v_aman_id, null, false),
    (v_hotel_id, v_trip_id, v_riya_id, null, false),
    (v_hotel_id, v_trip_id, v_karan_id, null, false);

  -- Expense 2: Dinner in Jaipur on Day 2 (₹2,400 paid by Riya, equal among everyone present)
  insert into public.expenses (
    trip_id, title, amount_minor, category, occurred_on,
    paid_by, split_type, split_scope, is_fixed, stop_id, notes, created_by
  )
  values (
    v_trip_id, 'Dinner in Jaipur', 240000, 'food', v_day1 + 1,
    v_riya_id, 'equal', 'everyone', false, v_jaipur_id,
    'Rajasthani thali dinner on Day 2', v_riya_id
  )
  returning id into v_dinner_id;

  if v_mode = 'completed' then
    -- Neha joins on Day 4 (today!)
    insert into public.trip_members (trip_id, user_id, display_name, role, joined_at, color, upi_id, join_order)
    values (v_trip_id, null, 'Neha', 'member', v_day4_ts, '#DB2777', 'neha@upi', 3)
    returning id into v_neha_id;

    -- Expense 3: Scooter Rental on Day 4 (₹1,200 paid by Karan, equal among all 4)
    insert into public.expenses (
      trip_id, title, amount_minor, category, occurred_on,
      paid_by, split_type, split_scope, is_fixed, stop_id, notes, created_by
    )
    values (
      v_trip_id, 'Scooter Rental in Pushkar', 120000, 'transport', v_today,
      v_karan_id, 'equal', 'everyone', false, v_pushkar_id,
      '2 scooters rented on Day 4 after Neha joined', v_karan_id
    )
    returning id into v_scooter_id;

    update public.trips set closed_by = v_aman_id where id = v_trip_id;
  end if;

  perform set_config('tripsplit.seeding', 'off', true);
  perform public._log_activity(
    v_trip_id, v_aman_id, 'trip.demo_seeded', 'trip', v_trip_id,
    jsonb_build_object('mode', v_mode)
  );

  return jsonb_build_object(
    'trip_id', v_trip_id,
    'join_code', v_code,
    'mode', v_mode
  );
end;
$$;

-- ============================================================================
-- 10. PRIVILEGES & SUPABASE REALTIME PUBLICATION
-- ============================================================================

revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;
revoke all on all tables in schema public from anon;
grant select on all tables in schema public to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.my_member_id(uuid)                                                      to authenticated;
grant execute on function public.is_trip_member(uuid)                                                    to authenticated;
grant execute on function public.is_trip_admin(uuid)                                                     to authenticated;
grant execute on function public.create_trip(text, date, date, text, smallint, text, jsonb, jsonb, text, bigint) to authenticated;
grant execute on function public.get_trip_preview(text)                                                  to authenticated;
grant execute on function public.join_trip(text, text, uuid, timestamptz, text)                          to authenticated;
grant execute on function public.get_trip_bundle(uuid)                                                   to authenticated;
grant execute on function public.update_trip(uuid, jsonb, integer)                                       to authenticated;
grant execute on function public.close_trip(uuid)                                                        to authenticated;
grant execute on function public.reopen_trip(uuid)                                                       to authenticated;
grant execute on function public.regenerate_join_code(uuid)                                              to authenticated;
grant execute on function public.add_member(uuid, text, timestamptz)                                     to authenticated;
grant execute on function public.update_member(uuid, jsonb, integer)                                     to authenticated;
grant execute on function public.mark_member_left(uuid, timestamptz)                                     to authenticated;
grant execute on function public.mark_member_returned(uuid)                                              to authenticated;
grant execute on function public.unlink_member_device(uuid)                                              to authenticated;
grant execute on function public.demo_switch_identity(uuid)                                              to authenticated;
grant execute on function public.add_stop(uuid, uuid, jsonb)                                             to authenticated;
grant execute on function public.update_stop(uuid, jsonb, integer)                                       to authenticated;
grant execute on function public.move_stop(uuid, uuid)                                                   to authenticated;
grant execute on function public.delete_stop(uuid)                                                       to authenticated;
grant execute on function public.restore_stop(uuid)                                                      to authenticated;
grant execute on function public.save_expense(uuid, jsonb, jsonb, integer)                               to authenticated;
grant execute on function public.delete_expense(uuid, integer)                                           to authenticated;
grant execute on function public.restore_expense(uuid)                                                   to authenticated;
grant execute on function public.record_payment(uuid, jsonb)                                             to authenticated;
grant execute on function public.delete_payment(uuid)                                                    to authenticated;
grant execute on function public.seed_demo_trip(text, text)                                              to authenticated;

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['trips', 'trip_members', 'stops', 'expenses', 'payments', 'activity_log'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

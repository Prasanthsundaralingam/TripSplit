-- ============================================================================
-- TripSplit v2 Incremental Patch (Avatars, Custom Join Times & Date Bounds)
-- Paste & Run once in Supabase -> SQL Editor -> New Query
-- ============================================================================

alter table public.trip_members add column if not exists avatar_url text;
alter table public.trip_members drop constraint if exists trip_members_avatar_url_check;
alter table public.trip_members add constraint trip_members_avatar_url_check
  check (avatar_url is null or char_length(avatar_url) <= 45000);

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

revoke execute on function public._check_stop_dates(public.trips, timestamptz, timestamptz) from public, anon, authenticated;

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

  if v_idx < coalesce(array_length(v_ids, 1), 0) then
    select leg_mode into v_inherited_leg from public.stops where id = v_ids[v_idx + 1];
  end if;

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
      detail = format('%s was not active on the trip at this expense date/time (admin override required).', v_bad_member);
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

revoke execute on function public._validate_expense(uuid) from public, anon, authenticated;
grant execute on function public.get_trip_preview(text)                         to authenticated;
grant execute on function public.join_trip(text, text, uuid, timestamptz, text) to authenticated;
grant execute on function public.get_trip_bundle(uuid)                          to authenticated;
grant execute on function public.update_member(uuid, jsonb, integer)            to authenticated;
grant execute on function public.add_stop(uuid, uuid, jsonb)                    to authenticated;
grant execute on function public.update_stop(uuid, jsonb, integer)              to authenticated;

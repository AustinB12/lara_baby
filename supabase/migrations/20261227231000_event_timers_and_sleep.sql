alter table public.babies
  add column time_zone text not null default 'UTC',
  add constraint babies_time_zone_check
    check (pg_catalog.timezone(time_zone, timestamptz '2000-01-01 00:00:00+00') is not null);

alter table public.events
  add column ended_at timestamptz,
  add column timer_state text,
  add column timer_revision integer not null default 0,
  drop constraint events_type_check,
  add constraint events_type_check
    check (type in ('feeding', 'diaper', 'medication', 'sleep')),
  add constraint events_timer_revision_check check (timer_revision >= 0),
  add constraint events_timer_interval_check check (
    case
      when timer_state is null then ended_at is null and timer_revision = 0
      when timer_state in ('running', 'paused') then ended_at is null
      when timer_state = 'completed' then ended_at is not null and ended_at >= occurred_at
      else false
    end
  ),
  add constraint events_timer_details_check check (
    case
      when type = 'sleep' then
        coalesce(timer_state in ('running', 'completed') and details->>'kind' in ('nap', 'night'), false)
      when timer_state is null then true
      when type = 'feeding' and details->>'method' = 'breast' then
        case when jsonb_typeof(details->'segments') = 'array'
             then jsonb_array_length(details->'segments') > 0
             else false end
      else false
    end
  );

create unique index events_one_active_timer_idx
  on public.events (baby_id, type)
  where timer_state in ('running', 'paused') and deleted_at is null;

create function public.start_event_timer(
  p_id uuid,
  p_baby_id uuid,
  p_type text,
  p_sleep_kind text default null,
  p_side text default null
)
returns public.events
language plpgsql
security invoker
set search_path = ''
as $$
declare
  started_at timestamptz := clock_timestamp();
  timer_details jsonb;
  saved public.events;
begin
  if p_type = 'sleep' and p_sleep_kind in ('nap', 'night') and p_side is null then
    timer_details := jsonb_build_object('kind', p_sleep_kind);
  elsif p_type = 'feeding' and p_side in ('left', 'right') and p_sleep_kind is null then
    timer_details := jsonb_build_object(
      'method', 'breast',
      'segments', jsonb_build_array(
        jsonb_build_object('side', p_side, 'started_at', started_at, 'ended_at', null)
      )
    );
  else
    raise exception 'Expected a sleep kind (nap or night) or a breastfeeding side (left or right)'
      using errcode = '22023';
  end if;

  insert into public.events (id, baby_id, type, occurred_at, timer_state, details)
  values (p_id, p_baby_id, p_type, started_at, 'running', timer_details)
  on conflict do nothing
  returning * into saved;
  if found then
    return saved;
  end if;

  select e.* into saved
  from public.events e
  where e.id = p_id and e.baby_id = p_baby_id and e.type = p_type
    and e.timer_state is not null;
  if found then
    return saved;
  end if;

  select e.* into saved
  from public.events e
  where e.baby_id = p_baby_id and e.type = p_type and e.deleted_at is null
    and e.timer_state in ('running', 'paused');
  if not found then
    raise exception 'Timer start could not be confirmed; refresh and retry' using errcode = '40001';
  end if;
  return saved;
end;
$$;

create function public.change_event_timer(
  p_id uuid,
  p_expected_state text,
  p_expected_revision integer,
  p_action text,
  p_side text default null
)
returns public.events
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.events;
  changed_at timestamptz;
  new_state text;
  segments jsonb;
  last_segment integer;
  next_side text;
begin
  select e.* into saved
  from public.events e
  where e.id = p_id and e.deleted_at is null
    and e.timer_state in ('running', 'paused') and e.timer_state = p_expected_state
    and e.timer_revision = p_expected_revision
  for update;
  if not found then
    raise exception 'Timer is no longer in the expected state; refresh before continuing'
      using errcode = '40001';
  end if;

  if p_action = 'stop' and p_side is null then
    new_state := 'completed';
  elsif saved.type = 'feeding' and saved.timer_state = 'running'
      and p_action = 'pause' and p_side is null then
    new_state := 'paused';
  elsif saved.type = 'feeding' and (
      (p_action = 'switch' and saved.timer_state = 'running' and p_side in ('left', 'right'))
      or (p_action = 'resume' and saved.timer_state = 'paused'
          and (p_side is null or p_side in ('left', 'right')))
    ) then
    new_state := 'running';
  else
    raise exception 'Invalid timer action for the current state' using errcode = '22023';
  end if;

  changed_at := clock_timestamp();
  if saved.type = 'feeding' then
    segments := saved.details->'segments';
    last_segment := jsonb_array_length(segments) - 1;
    if saved.timer_state = 'running' then
      segments := jsonb_set(segments, array[last_segment::text, 'ended_at'], to_jsonb(changed_at));
    end if;
    if new_state = 'running' then
      next_side := coalesce(p_side, segments->last_segment->>'side');
      segments := segments || jsonb_build_array(
        jsonb_build_object('side', next_side, 'started_at', changed_at, 'ended_at', null)
      );
    end if;
    saved.details := jsonb_set(saved.details, '{segments}', segments);
  end if;

  update public.events e
  set timer_state = new_state,
      ended_at = case when new_state = 'completed' then changed_at end,
      timer_revision = e.timer_revision + 1,
      details = saved.details
  where e.id = p_id
  returning e.* into strict saved;
  return saved;
end;
$$;

revoke execute on function public.start_event_timer(uuid, uuid, text, text, text) from public, anon;
revoke execute on function public.change_event_timer(uuid, text, integer, text, text) from public, anon;
grant execute on function public.start_event_timer(uuid, uuid, text, text, text) to authenticated;
grant execute on function public.change_event_timer(uuid, text, integer, text, text) to authenticated;

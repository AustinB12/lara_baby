create table public.pumping_sides (
  parent_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  session_id uuid not null,
  side text not null check (side in ('left', 'right')),
  started_at timestamptz not null default clock_timestamp(),
  ended_at timestamptz,
  amount_ml numeric,
  primary key (parent_id, session_id, side),
  check (ended_at is null or ended_at >= started_at),
  check (amount_ml is null or (ended_at is not null and amount_ml >= 0 and amount_ml < 'Infinity'::numeric))
);

create unique index pumping_sides_one_active_per_parent_idx
  on public.pumping_sides (parent_id, side)
  where ended_at is null;

alter table public.pumping_sides enable row level security;
revoke all on public.pumping_sides from public, anon, authenticated;
grant select, insert, update on public.pumping_sides to authenticated;

create policy own_pumping_sides on public.pumping_sides for all to authenticated
  using (parent_id = (select auth.uid()))
  with check (parent_id = (select auth.uid()));

alter publication supabase_realtime add table public.pumping_sides;

create function public.start_pumping(p_session_id uuid, p_side text)
returns setof public.pumping_sides
language plpgsql
security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  started timestamptz := clock_timestamp();
begin
  if p_side is null or p_side not in ('left', 'right', 'both') then
    raise exception 'Expected left, right, or both' using errcode = '22023';
  end if;

  insert into public.pumping_sides (parent_id, session_id, side, started_at)
  select owner_id, p_session_id, requested.side, started
  from (values ('left'), ('right')) as requested(side)
  where p_side in ('both', requested.side)
  order by requested.side
  on conflict do nothing;

  return query
    select distinct on (p.side) p.*
    from public.pumping_sides p
    where p.parent_id = owner_id and p_side in ('both', p.side)
      and (p.session_id = p_session_id or p.ended_at is null)
    order by p.side, (p.session_id = p_session_id) desc;
end;
$$;

create function public.stop_pumping_side(p_session_id uuid, p_side text, p_amount_ml numeric default null)
returns public.pumping_sides
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.pumping_sides;
begin
  update public.pumping_sides p
  set ended_at = clock_timestamp(), amount_ml = p_amount_ml
  where p.parent_id = (select auth.uid()) and p.session_id = p_session_id
    and p.side = p_side and p.ended_at is null
  returning p.* into saved;
  if not found then
    raise exception 'Pumping side is no longer active; refresh before continuing' using errcode = '40001';
  end if;
  return saved;
end;
$$;

revoke execute on function public.start_pumping(uuid, text) from public, anon;
revoke execute on function public.stop_pumping_side(uuid, text, numeric) from public, anon;
grant execute on function public.start_pumping(uuid, text) to authenticated;
grant execute on function public.stop_pumping_side(uuid, text, numeric) to authenticated;

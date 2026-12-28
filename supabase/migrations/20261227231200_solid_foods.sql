alter table public.events
  drop constraint events_type_check,
  add constraint events_type_check
    check (type in ('feeding', 'diaper', 'medication', 'sleep', 'solid')),
  add constraint events_solid_details_check check (
    type <> 'solid' or coalesce(
      jsonb_typeof(details->'food_key') = 'string' and btrim(details->>'food_key') <> ''
      and jsonb_typeof(details->'food_name') = 'string' and btrim(details->>'food_name') <> '',
      false
    )
  );

create index events_solid_food_history_idx
  on public.events (baby_id, (details->>'food_key'), occurred_at, id)
  where type = 'solid' and deleted_at is null;

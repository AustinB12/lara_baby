alter table public.babies
  add column night_sleep_start smallint not null default 19,
  add column night_sleep_end smallint not null default 6,
  add constraint babies_night_sleep_hours_check
    check (
      night_sleep_start between 0 and 23
      and night_sleep_end between 0 and 23
      and night_sleep_start <> night_sleep_end
    );

grant update (time_zone, night_sleep_start, night_sleep_end) on public.babies to authenticated;

create policy update_family_baby_settings
  on public.babies
  for update
  to authenticated
  using (is_family(id))
  with check (is_family(id));

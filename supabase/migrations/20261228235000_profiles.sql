create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 50)
);

-- Copy existing names over. Someone with a different name per baby keeps the first alphabetically.
insert into public.profiles (id, display_name)
select u.id, coalesce(
  (select left(btrim(m.display_name), 50) from public.family_members m
   where m.user_id = u.id and btrim(m.display_name) <> ''
   order by m.display_name limit 1),
  nullif(left(split_part(u.email, '@', 1), 50), ''),
  'Family member')
from auth.users u;

-- Point family_members at profiles, so names can be fetched in one query.
-- The old display_name column stays until every installed app has updated.
alter table public.family_members
  alter column display_name drop not null,
  drop constraint family_members_user_id_fkey,
  add constraint family_members_user_id_fkey
    foreign key (user_id) references public.profiles (id) on delete cascade;

create function public.shares_baby_with(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.family_members mine
    join public.family_members theirs using (baby_id)
    where mine.user_id = (select auth.uid()) and theirs.user_id = other
  );
$$;
revoke execute on function public.shares_baby_with(uuid) from public, anon;
grant execute on function public.shares_baby_with(uuid) to authenticated;

alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select, update (display_name) on public.profiles to authenticated;

create policy read_family_profiles on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.shares_baby_with(id));
create policy update_own_profile on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Give every new account a profile.
create function public.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(left(split_part(new.email, '@', 1), 50), ''), 'Family member'));
  return new;
end;
$$;
revoke execute on function public.create_profile() from public, anon, authenticated;
create trigger create_profile after insert on auth.users
  for each row execute function public.create_profile();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'event-photos',
  'event-photos',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create function public.event_photo_baby_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1] ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then ((storage.foldername(p_name))[1])::uuid
    else null::uuid
  end
$$;

create policy read_family_event_photos
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'event-photos'
    and public.is_family(public.event_photo_baby_id(name))
  );

create policy add_family_event_photos
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'event-photos'
    and public.is_family(public.event_photo_baby_id(name))
  );

create policy update_family_event_photos
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'event-photos'
    and public.is_family(public.event_photo_baby_id(name))
  )
  with check (
    bucket_id = 'event-photos'
    and public.is_family(public.event_photo_baby_id(name))
  );

create policy delete_family_event_photos
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'event-photos'
    and public.is_family(public.event_photo_baby_id(name))
  );

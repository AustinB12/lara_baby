insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

alter table public.profiles
  add column avatar_path text
    check (avatar_path ~ ('^' || id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$'));

grant update (avatar_path) on public.profiles to authenticated;

-- Keep any broader Storage policies from exposing the private avatars bucket.
create policy restrict_avatars_to_owner on storage.objects
  as restrictive for all to public
  using (bucket_id <> 'avatars' or (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id <> 'avatars' or (storage.foldername(name))[1] = (select auth.uid())::text);

create policy read_own_avatar on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy upload_own_avatar on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy delete_own_avatar on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

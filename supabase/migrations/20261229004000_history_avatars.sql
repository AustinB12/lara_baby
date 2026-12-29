drop policy restrict_avatars_to_owner on storage.objects;

-- Only the current profile photo is shared. Old and unlinked uploads remain owner-only.
create policy restrict_avatar_reads on storage.objects
  as restrictive for select to authenticated
  using (
    bucket_id <> 'avatars'
    or (storage.foldername(name))[1] = (select auth.uid())::text
    or exists (
      select 1
      from public.profiles p
      where p.avatar_path = storage.objects.name
        and public.shares_baby_with(p.id)
    )
  );

create policy block_anonymous_avatar_reads on storage.objects
  as restrictive for select to anon
  using (bucket_id <> 'avatars');

alter policy read_own_avatar on storage.objects rename to read_allowed_avatars;
alter policy read_allowed_avatars on storage.objects using (bucket_id = 'avatars');

-- Keep other Storage policies from granting writes to a caregiver's avatar.
create policy restrict_avatar_uploads on storage.objects
  as restrictive for insert to public
  with check (bucket_id <> 'avatars' or (storage.foldername(name))[1] = (select auth.uid())::text);

create policy restrict_avatar_updates on storage.objects
  as restrictive for update to public
  using (bucket_id <> 'avatars' or (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id <> 'avatars' or (storage.foldername(name))[1] = (select auth.uid())::text);

create policy restrict_avatar_deletes on storage.objects
  as restrictive for delete to public
  using (bucket_id <> 'avatars' or (storage.foldername(name))[1] = (select auth.uid())::text);

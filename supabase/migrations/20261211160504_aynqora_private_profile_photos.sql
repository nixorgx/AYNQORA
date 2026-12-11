-- One private, non-versioned avatar per authenticated account.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types,versioning_status)
values ('ayn-profile-photos','ayn-profile-photos',false,262144,array['image/webp']::text[],'DISABLED');
create policy "ayn_avatar_read_own" on storage.objects for select to authenticated
using (bucket_id = 'ayn-profile-photos' and name = ((select auth.uid())::text || '/avatar.webp'));
create policy "ayn_avatar_insert_own" on storage.objects for insert to authenticated
with check (bucket_id = 'ayn-profile-photos' and name = ((select auth.uid())::text || '/avatar.webp'));
create policy "ayn_avatar_replace_own" on storage.objects for update to authenticated
using (bucket_id = 'ayn-profile-photos' and name = ((select auth.uid())::text || '/avatar.webp'))
with check (bucket_id = 'ayn-profile-photos' and name = ((select auth.uid())::text || '/avatar.webp'));
create policy "ayn_avatar_delete_own" on storage.objects for delete to authenticated
using (bucket_id = 'ayn-profile-photos' and name = ((select auth.uid())::text || '/avatar.webp'));

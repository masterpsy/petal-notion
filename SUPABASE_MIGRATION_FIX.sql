-- Petal Notion: security and compatibility migration for an existing project.
-- This migration preserves existing tables and rows. It replaces RLS policies,
-- scopes storage writes to each user's folder, and enables app Realtime tables.

-- Private helpers prevent recursive RLS checks when policies need to inspect
-- pages and collaborators. They are not exposed through the Data API.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_page_owner(p_page_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.pages p
    where p.id = p_page_id
      and p.owner_id = (select auth.uid())
  );
$$;

create or replace function private.has_page_access(p_page_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_page_owner(p_page_id)
    or exists (
      select 1
      from public.page_collaborators pc
      where pc.page_id = p_page_id
        and pc.user_id = (select auth.uid())
    );
$$;

create or replace function private.can_edit_page(p_page_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_page_owner(p_page_id)
    or exists (
      select 1
      from public.page_collaborators pc
      where pc.page_id = p_page_id
        and pc.user_id = (select auth.uid())
        and pc.role = 'editor'
    );
$$;

revoke all on function private.is_page_owner(uuid) from public, anon;
revoke all on function private.has_page_access(uuid) from public, anon;
revoke all on function private.can_edit_page(uuid) from public, anon;
grant execute on function private.is_page_owner(uuid) to authenticated;
grant execute on function private.has_page_access(uuid) to authenticated;
grant execute on function private.can_edit_page(uuid) to authenticated;

-- Remove the previous broad or incomplete policies, plus this migration's
-- names so it can be safely re-run.
drop policy if exists "Profiles are viewable by everyone" on public.profiles;
drop policy if exists "Users can update own profile" on public.profiles;
drop policy if exists "Users can insert own profile" on public.profiles;
drop policy if exists "Owners manage own pages" on public.pages;
drop policy if exists "Collaborators view pages" on public.pages;
drop policy if exists "Block full access via page owner" on public.blocks;
drop policy if exists "Block read via collaborator" on public.blocks;
drop policy if exists "Public read page covers" on storage.objects;
drop policy if exists "Authenticated upload page covers" on storage.objects;
drop policy if exists "Authenticated delete page covers" on storage.objects;

drop policy if exists "Users read own profile" on public.profiles;
drop policy if exists "Users insert own profile" on public.profiles;
drop policy if exists "Users update own profile" on public.profiles;
drop policy if exists "Users can read accessible pages" on public.pages;
drop policy if exists "Owners create pages" on public.pages;
drop policy if exists "Editors update pages" on public.pages;
drop policy if exists "Owners update pages" on public.pages;
drop policy if exists "Owners delete pages" on public.pages;
drop policy if exists "Users read accessible collaborators" on public.page_collaborators;
drop policy if exists "Owners add collaborators" on public.page_collaborators;
drop policy if exists "Owners remove collaborators" on public.page_collaborators;
drop policy if exists "Users read accessible blocks" on public.blocks;
drop policy if exists "Editors create blocks" on public.blocks;
drop policy if exists "Editors update blocks" on public.blocks;
drop policy if exists "Editors delete blocks" on public.blocks;
drop policy if exists "Users upload own page covers" on storage.objects;
drop policy if exists "Users delete own page covers" on storage.objects;

-- Profiles are private to the signed-in owner.
create policy "Users read own profile" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);
create policy "Users insert own profile" on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = id);
create policy "Users update own profile" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- Page owners manage page metadata. Collaborators can read shared pages.
-- Keeping page updates owner-only prevents a collaborator from changing owner_id.
create policy "Users can read accessible pages" on public.pages
  for select to authenticated
  using (private.has_page_access(id));
create policy "Owners create pages" on public.pages
  for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Owners update pages" on public.pages
  for update to authenticated
  using (private.is_page_owner(id))
  with check ((select auth.uid()) = owner_id);
create policy "Owners delete pages" on public.pages
  for delete to authenticated
  using (private.is_page_owner(id));

-- Owners manage collaborator invitations; collaborators can see their own entry.
create policy "Users read accessible collaborators" on public.page_collaborators
  for select to authenticated
  using (private.is_page_owner(page_id) or (select auth.uid()) = user_id);
create policy "Owners add collaborators" on public.page_collaborators
  for insert to authenticated
  with check (private.is_page_owner(page_id));
create policy "Owners remove collaborators" on public.page_collaborators
  for delete to authenticated
  using (private.is_page_owner(page_id));

-- Owners and editor collaborators can edit blocks; viewers are read-only.
create policy "Users read accessible blocks" on public.blocks
  for select to authenticated
  using (private.has_page_access(page_id));
create policy "Editors create blocks" on public.blocks
  for insert to authenticated
  with check (private.can_edit_page(page_id));
create policy "Editors update blocks" on public.blocks
  for update to authenticated
  using (private.can_edit_page(page_id))
  with check (private.can_edit_page(page_id));
create policy "Editors delete blocks" on public.blocks
  for delete to authenticated
  using (private.can_edit_page(page_id));

-- Public bucket reads are intentional for cover URLs. Upload/delete are limited
-- to objects under the authenticated user's own UUID folder.
create policy "Public read page covers" on storage.objects
  for select
  using (bucket_id = 'page-covers');
create policy "Users upload own page covers" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'page-covers'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Users delete own page covers" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'page-covers'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Explicit grants for the app's signed-in client. RLS remains the row-level gate.
revoke all on table public.profiles, public.pages, public.blocks, public.page_collaborators
  from anon, authenticated;
grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table public.pages to authenticated;
grant select, insert, update, delete on table public.blocks to authenticated;
grant select, insert, delete on table public.page_collaborators to authenticated;

-- Enable Postgres Changes for the app's block and page subscriptions.
-- Cover foreign keys used by ownership, page lookup, and collaborator lookup.
-- These may show as unused until the app has real records and query traffic.
create index if not exists pages_owner_id_idx on public.pages(owner_id);
create index if not exists blocks_page_id_idx on public.blocks(page_id);
create index if not exists blocks_created_by_idx on public.blocks(created_by);
create index if not exists page_collaborators_user_id_idx on public.page_collaborators(user_id);

alter table public.blocks replica identity full;
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'blocks'
  ) then
    alter publication supabase_realtime add table public.blocks;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'pages'
  ) then
    alter publication supabase_realtime add table public.pages;
  end if;
end;
$$;

-- Remove legacy public-schema helper functions after policies no longer depend on them.
drop function if exists public.is_page_owner(uuid);
drop function if exists public.has_page_access(uuid);
drop function if exists public.can_edit_page(uuid);

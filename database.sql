-- ============================================================
-- Petal — Supabase schema and security policies
-- Safe to re-run: tables/bucket are created if missing and
-- policies/functions are replaced without deleting user data.
-- ============================================================

create extension if not exists "uuid-ossp";

create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  display_name text,
  avatar_url text,
  updated_at timestamptz default now()
);

create table if not exists public.pages (
  id uuid default uuid_generate_v4() primary key,
  owner_id uuid references auth.users(id) on delete cascade not null,
  title text default 'Untitled page',
  icon text default '📄',
  cover_url text,
  trashed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.blocks (
  id uuid default uuid_generate_v4() primary key,
  page_id uuid references public.pages(id) on delete cascade not null,
  type text default 'paragraph',
  content text default '',
  checked boolean default false,
  position integer default 0,
  created_by uuid references auth.users(id),
  updated_at timestamptz default now()
);

create table if not exists public.page_collaborators (
  page_id uuid references public.pages(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  role text default 'editor' check (role in ('editor', 'viewer')),
  created_at timestamptz default now(),
  primary key (page_id, user_id)
);

insert into storage.buckets (id, name, public)
values ('page-covers', 'page-covers', true)
on conflict (id) do update set public = excluded.public;

alter table public.profiles enable row level security;
alter table public.pages enable row level security;
alter table public.blocks enable row level security;
alter table public.page_collaborators enable row level security;

-- Security-definer helpers avoid recursive RLS checks between pages
-- and page_collaborators. They only return access decisions.
create or replace function public.is_page_owner(p_page_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.pages p
    where p.id = p_page_id and p.owner_id = auth.uid()
  );
$$;

create or replace function public.has_page_access(p_page_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_page_owner(p_page_id) or exists (
    select 1 from public.page_collaborators pc
    where pc.page_id = p_page_id and pc.user_id = auth.uid()
  );
$$;

create or replace function public.can_edit_page(p_page_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.is_page_owner(p_page_id) or exists (
    select 1 from public.page_collaborators pc
    where pc.page_id = p_page_id
      and pc.user_id = auth.uid()
      and pc.role = 'editor'
  );
$$;

revoke all on function public.is_page_owner(uuid) from public;
revoke all on function public.has_page_access(uuid) from public;
revoke all on function public.can_edit_page(uuid) from public;
grant execute on function public.is_page_owner(uuid) to authenticated;
grant execute on function public.has_page_access(uuid) to authenticated;
grant execute on function public.can_edit_page(uuid) to authenticated;

-- Remove the earlier permissive policies and replace them with least-privilege rules.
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
create policy "Users read own profile" on public.profiles
  for select to authenticated using (auth.uid() = id);
create policy "Users insert own profile" on public.profiles
  for insert to authenticated with check (auth.uid() = id);
create policy "Users update own profile" on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "Users can read accessible pages" on public.pages;
drop policy if exists "Owners create pages" on public.pages;
drop policy if exists "Editors update pages" on public.pages;
drop policy if exists "Owners delete pages" on public.pages;
create policy "Users can read accessible pages" on public.pages
  for select to authenticated using (public.has_page_access(id));
create policy "Owners create pages" on public.pages
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "Editors update pages" on public.pages
  for update to authenticated using (public.can_edit_page(id))
  with check (public.can_edit_page(id));
create policy "Owners delete pages" on public.pages
  for delete to authenticated using (public.is_page_owner(id));

drop policy if exists "Users read accessible collaborators" on public.page_collaborators;
drop policy if exists "Owners add collaborators" on public.page_collaborators;
drop policy if exists "Owners remove collaborators" on public.page_collaborators;
create policy "Users read accessible collaborators" on public.page_collaborators
  for select to authenticated
  using (public.is_page_owner(page_id) or auth.uid() = user_id);
create policy "Owners add collaborators" on public.page_collaborators
  for insert to authenticated with check (public.is_page_owner(page_id));
create policy "Owners remove collaborators" on public.page_collaborators
  for delete to authenticated using (public.is_page_owner(page_id));

drop policy if exists "Users read accessible blocks" on public.blocks;
drop policy if exists "Editors create blocks" on public.blocks;
drop policy if exists "Editors update blocks" on public.blocks;
drop policy if exists "Editors delete blocks" on public.blocks;
create policy "Users read accessible blocks" on public.blocks
  for select to authenticated using (public.has_page_access(page_id));
create policy "Editors create blocks" on public.blocks
  for insert to authenticated with check (public.can_edit_page(page_id));
create policy "Editors update blocks" on public.blocks
  for update to authenticated using (public.can_edit_page(page_id))
  with check (public.can_edit_page(page_id));
create policy "Editors delete blocks" on public.blocks
  for delete to authenticated using (public.can_edit_page(page_id));

create policy "Public read page covers" on storage.objects
  for select using (bucket_id = 'page-covers');
create policy "Users upload own page covers" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'page-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
create policy "Users delete own page covers" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'page-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.pages to authenticated;
grant select, insert, update, delete on public.blocks to authenticated;
grant select, insert, update, delete on public.page_collaborators to authenticated;

alter table public.blocks replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'blocks'
     ) then
    alter publication supabase_realtime add table public.blocks;
  end if;
end;
$$;

-- Google OAuth must also be enabled in Supabase Authentication > Providers,
-- and the deployed GitHub Pages URL must be in Authentication > URL Configuration.

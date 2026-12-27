-- ============================================================
-- Petal — Supabase Schema
-- Run this in the Supabase SQL Editor
-- ============================================================

-- 1. Extensions
create extension if not exists "uuid-ossp";

-- 2. Tables
create table profiles (
  id uuid references auth.users on delete cascade primary key,
  display_name text,
  avatar_url text,
  updated_at timestamptz default now()
);

create table pages (
  id uuid default uuid_generate_v4() primary key,
  owner_id uuid references auth.users(id) on delete cascade not null,
  title text default 'Untitled page',
  icon text default '📄',
  cover_url text,
  trashed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table blocks (
  id uuid default uuid_generate_v4() primary key,
  page_id uuid references pages(id) on delete cascade not null,
  type text default 'paragraph',
  content text default '',
  checked boolean default false,
  position integer default 0,
  created_by uuid references auth.users(id),
  updated_at timestamptz default now()
);

create table page_collaborators (
  page_id uuid references pages(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  role text default 'editor' check (role in ('editor', 'viewer')),
  created_at timestamptz default now(),
  primary key (page_id, user_id)
);

-- 3. Storage bucket for cover images
insert into storage.buckets (id, name, public) values ('page-covers', 'page-covers', true);

-- 4. Row Level Security
alter table profiles enable row level security;
alter table pages enable row level security;
alter table blocks enable row level security;
alter table page_collaborators enable row level security;

-- Profiles: everyone can read, users update their own
create policy "Profiles are viewable by everyone" on profiles
  for select using ( true );
create policy "Users can update own profile" on profiles
  for update using ( auth.uid() = id );
create policy "Users can insert own profile" on profiles
  for insert with check ( auth.uid() = id );

-- Pages: owner has full access; collaborators based on role
create policy "Owners manage own pages" on pages
  for all using ( auth.uid() = owner_id );
create policy "Collaborators view pages" on pages
  for select using (
    exists (
      select 1 from page_collaborators
      where page_id = pages.id and user_id = auth.uid()
    )
  );
create policy "Editors update pages" on pages
  for update using (
    exists (
      select 1 from page_collaborators
      where page_id = pages.id and user_id = auth.uid() and role = 'editor'
    )
    or auth.uid() = owner_id
  );

-- Blocks: access governed by page ownership / collaboration
create policy "Block access via page owner" on blocks
  for all using (
    exists (
      select 1 from pages
      where pages.id = blocks.page_id and pages.owner_id = auth.uid()
    )
  );
create policy "Block read via collaborator" on blocks
  for select using (
    exists (
      select 1 from page_collaborators
      where page_id = blocks.page_id and user_id = auth.uid()
    )
  );
create policy "Block write via editor collaborator" on blocks
  for insert, update, delete using (
    exists (
      select 1 from page_collaborators
      where page_id = blocks.page_id and user_id = auth.uid() and role = 'editor'
    )
    or exists (
      select 1 from pages
      where pages.id = blocks.page_id and pages.owner_id = auth.uid()
    )
  );

-- Storage: public read; authenticated users can upload/manage covers
create policy "Public read page covers" on storage.objects
  for select using ( bucket_id = 'page-covers' );
create policy "Authenticated upload page covers" on storage.objects
  for insert with check ( bucket_id = 'page-covers' and auth.role() = 'authenticated' );
create policy "Authenticated delete page covers" on storage.objects
  for delete using ( bucket_id = 'page-covers' and auth.role() = 'authenticated' );

-- ============================================================
-- Next steps after running this SQL:
-- 1. Go to Authentication > Settings > Enable email confirmations (optional, off for dev)
-- 2. Copy your Project URL and anon key from Settings > API
-- 3. Paste them into supabase.js
-- ============================================================

-- Cloud Deployment Schema (Supabase Postgres + Storage)
-- Run this in your Supabase SQL Editor when ready to sync across lab PC, laptop, and phone.

create table if not exists public.research_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  source_type text not null check (source_type in ('pdf', 'url', 'spreadsheet', 'image', 'file')),
  source_url text default '',
  file_name text default '',
  file_path text default '',
  file_mime text default '',
  file_size bigint default 0,
  location_ref text default '',
  page_number integer,
  finding text not null,
  usage_note text default '',
  experiment text default '',
  organism text default '',
  topic text default '',
  status text not null default 'To Try' check (status in ('To Try', 'Active Experiment', 'Verified', 'Reference')),
  pinned boolean not null default false,
  is_sample boolean not null default false,
  preview_json jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_entries_experiment on public.research_entries(experiment);
create index if not exists idx_entries_organism on public.research_entries(organism);
create index if not exists idx_entries_status on public.research_entries(status);

alter table public.research_entries enable row level security;

create policy "Users manage own research entries"
  on public.research_entries
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Create a storage bucket named 'research-files' in Supabase Storage for PDFs, Excel sheets, and figures.

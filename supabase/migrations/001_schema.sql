-- Run once in the Supabase SQL editor.

-- One row per presentation. The pipeline keeps its working state in "state".
create table if not exists public.decks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  client_id text,
  ip_hash text,
  title text default '',
  prompt text not null,
  material text default '',
  options jsonb not null default '{}'::jsonb,
  status text not null default 'queued',
  stage text not null default 'plan',
  state jsonb not null default '{}'::jsonb,
  summary jsonb,
  error text,
  lease_until timestamptz,
  featured boolean not null default false
);
create index if not exists decks_client_idx on public.decks (client_id, created_at desc);
create index if not exists decks_created_idx on public.decks (created_at desc);
create index if not exists decks_featured_idx on public.decks (featured) where featured;

-- A copy of the structured slide description for every version, so the file can always be rebuilt.
create table if not exists public.deck_versions (
  id bigint generated always as identity primary key,
  deck_id uuid not null references public.decks (id) on delete cascade,
  version int not null,
  stage text,
  spec jsonb not null,
  created_at timestamptz not null default now(),
  unique (deck_id, version)
);

-- Only the server (secret key) reads and writes these tables. The browser never talks to the database.
alter table public.decks enable row level security;
alter table public.deck_versions enable row level security;
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.decks, public.deck_versions to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Public bucket for slide previews, diagrams, photos and the exported .pptx files.
insert into storage.buckets (id, name, public)
values ('decks', 'decks', true)
on conflict (id) do nothing;

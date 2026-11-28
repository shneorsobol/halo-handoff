-- Run once in Supabase: SQL Editor -> New query -> paste -> Run
create table if not exists public.docs (
  path text primary key,
  parent text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists docs_parent_idx on public.docs(parent);
alter table public.docs enable row level security;
drop policy if exists "crew all" on public.docs;
create policy "crew all" on public.docs for all to anon using (true) with check (true);
alter table public.docs replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

create table if not exists public.resurect_documents (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  title        text not null default 'Untitled document',
  content      text not null default '',
  word_count   int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  type         text not null default 'text',
  storage_path text
);
create index if not exists resurect_documents_user_id_idx on public.resurect_documents (user_id);
create index if not exists resurect_documents_updated_at_idx on public.resurect_documents (updated_at desc);
alter table public.resurect_documents enable row level security;
grant select, insert, update, delete on public.resurect_documents to authenticated;
grant all on public.resurect_documents to service_role;
create policy "Users can manage their own document" on public.resurect_documents for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

insert into storage.buckets (id, name, public) values ('resurect-files', 'resurect-files', false)
  on conflict (id) do nothing;
create policy "Users manage own files" on storage.objects for all
  using (bucket_id = 'resurect-files' and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'resurect-files' and auth.uid()::text = (storage.foldername(name))[1]);

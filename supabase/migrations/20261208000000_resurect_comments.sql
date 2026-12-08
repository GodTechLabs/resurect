create table if not exists public.resurect_comments (
  id          uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.resurect_documents(id) on delete cascade,
  user_id     uuid not null,
  parent_id   uuid references public.resurect_comments(id) on delete cascade,
  anchor_id   text not null,
  quoted_text text not null default '',
  body        text not null,
  author_name text not null default '',
  resolved    boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists resurect_comments_document_idx on public.resurect_comments (document_id, created_at);
create index if not exists resurect_comments_anchor_idx on public.resurect_comments (document_id, anchor_id);

alter table public.resurect_comments enable row level security;

drop policy if exists "Users manage comments on their own documents" on public.resurect_comments;
create policy "Users manage comments on their own documents"
  on public.resurect_comments for all
  using (exists (select 1 from public.resurect_documents d where d.id = resurect_comments.document_id and d.user_id = auth.uid()))
  with check (auth.uid() = user_id and exists (select 1 from public.resurect_documents d where d.id = resurect_comments.document_id and d.user_id = auth.uid()));

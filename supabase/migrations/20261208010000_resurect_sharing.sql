create table public.resurect_shares (
  id            uuid primary key default gen_random_uuid(),
  document_id   uuid not null references public.resurect_documents(id) on delete cascade,
  role          text not null check (role in ('viewer','commenter','editor')),
  label         text not null default '',
  token         uuid not null unique default gen_random_uuid(),
  user_id       uuid,
  claimed_email text,
  expires_at    timestamptz not null default now() + interval '14 days',
  created_at    timestamptz not null default now()
);
create index resurect_shares_lookup on public.resurect_shares (document_id, user_id);
alter table public.resurect_shares enable row level security;

-- security definer so document and share policies do not recurse into each other
create function public.resurect_role(doc uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select 'owner' from public.resurect_documents d where d.id = doc and d.user_id = auth.uid()),
    (select s.role from public.resurect_shares s
      where s.document_id = doc and s.user_id = auth.uid()
      order by case s.role when 'editor' then 3 when 'commenter' then 2 else 1 end desc
      limit 1))
$$;

create function public.resurect_claim_invite(invite uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.resurect_shares;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into s from public.resurect_shares where token = invite for update;
  if not found then raise exception 'This invite link is not valid'; end if;
  if s.user_id = auth.uid() or public.resurect_role(s.document_id) = 'owner' then return s.document_id; end if;
  if s.user_id is not null then raise exception 'This invite link has already been used'; end if;
  if s.expires_at < now() then raise exception 'This invite link has expired'; end if;
  update public.resurect_shares set user_id = auth.uid(), claimed_email = auth.jwt()->>'email' where id = s.id;
  return s.document_id;
end $$;

revoke execute on function public.resurect_role(uuid), public.resurect_claim_invite(uuid) from public, anon;
grant execute on function public.resurect_role(uuid), public.resurect_claim_invite(uuid) to authenticated;

create policy "Owners manage shares" on public.resurect_shares for all to authenticated
  using (public.resurect_role(document_id) = 'owner')
  with check (public.resurect_role(document_id) = 'owner');

create policy "Members read shared documents" on public.resurect_documents for select to authenticated
  using (public.resurect_role(id) is not null);
create policy "Editors update shared documents" on public.resurect_documents for update to authenticated
  using (public.resurect_role(id) = 'editor')
  with check (public.resurect_role(id) = 'editor');

create function public.resurect_guard_document() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is distinct from old.user_id and auth.uid() is not null and
     (new.id, new.user_id, new.type, new.storage_path, new.created_at)
       is distinct from (old.id, old.user_id, old.type, old.storage_path, old.created_at) then
    raise exception 'Only the owner can change that';
  end if;
  return new;
end $$;
create trigger resurect_guard_document before update on public.resurect_documents
  for each row execute function public.resurect_guard_document();

-- folder check: a document can only expose files from its own owner's folder
create policy "Members read shared files" on storage.objects for select to authenticated
  using (bucket_id = 'resurect-files' and exists (
    select 1 from public.resurect_documents d
    where d.storage_path = storage.objects.name
      and d.user_id::text = (storage.foldername(storage.objects.name))[1]
      and public.resurect_role(d.id) is not null));
create policy "Editors update shared files" on storage.objects for update to authenticated
  using (bucket_id = 'resurect-files' and exists (
    select 1 from public.resurect_documents d
    where d.storage_path = storage.objects.name
      and d.user_id::text = (storage.foldername(storage.objects.name))[1]
      and public.resurect_role(d.id) = 'editor'))
  with check (bucket_id = 'resurect-files' and exists (
    select 1 from public.resurect_documents d
    where d.storage_path = storage.objects.name
      and d.user_id::text = (storage.foldername(storage.objects.name))[1]
      and public.resurect_role(d.id) = 'editor'));

drop policy "Users manage comments on their own documents" on public.resurect_comments;
create policy "Members read comments" on public.resurect_comments for select to authenticated
  using (public.resurect_role(document_id) is not null);
create policy "Commenters add comments" on public.resurect_comments for insert to authenticated
  with check (user_id = auth.uid() and public.resurect_role(document_id) in ('owner','editor','commenter'));
create policy "Update comments" on public.resurect_comments for update to authenticated
  using (public.resurect_role(document_id) in ('owner','editor')
         or (user_id = auth.uid() and public.resurect_role(document_id) = 'commenter'))
  with check (public.resurect_role(document_id) in ('owner','editor','commenter'));
create policy "Delete comments" on public.resurect_comments for delete to authenticated
  using (public.resurect_role(document_id) = 'owner'
         or (user_id = auth.uid() and public.resurect_role(document_id) is not null));

create function public.resurect_guard_comment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.author_name := split_part(coalesce(auth.jwt()->>'email','user'), '@', 1);
    if new.parent_id is not null and not exists (
      select 1 from public.resurect_comments p where p.id = new.parent_id and p.document_id = new.document_id) then
      raise exception 'Reply does not match its thread';
    end if;
  elsif (new.document_id, new.user_id, new.parent_id, new.anchor_id, new.author_name)
          is distinct from (old.document_id, old.user_id, old.parent_id, old.anchor_id, old.author_name)
        or (new.user_id <> auth.uid() and (new.body, new.quoted_text) is distinct from (old.body, old.quoted_text)) then
    raise exception 'You cannot change someone else''s comment';
  end if;
  return new;
end $$;
create trigger resurect_guard_comment before insert or update on public.resurect_comments
  for each row execute function public.resurect_guard_comment();

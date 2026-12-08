create table public.resurect_ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.resurect_ai_usage enable row level security;

-- Counts one AI page. False once the person (30) or the whole app (150) hits today's limit.
create function public.resurect_use_ai(who uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('resurect_ai_usage'));
  if coalesce((select count from public.resurect_ai_usage where user_id = who and day = current_date), 0) >= 30
     or coalesce((select sum(count) from public.resurect_ai_usage where day = current_date), 0) >= 150 then
    return false;
  end if;
  insert into public.resurect_ai_usage as u (user_id, count) values (who, 1)
  on conflict (user_id, day) do update set count = u.count + 1;
  return true;
end $$;
revoke execute on function public.resurect_use_ai(uuid) from public, anon, authenticated;
grant execute on function public.resurect_use_ai(uuid) to service_role;

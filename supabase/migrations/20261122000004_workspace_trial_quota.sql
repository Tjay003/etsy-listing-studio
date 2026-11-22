alter table public.workspaces
  add column if not exists trial_listings_used int not null default 0 check (trial_listings_used >= 0),
  add column if not exists trial_listings_limit int not null default 10 check (trial_listings_limit >= 0);

create or replace function public.consume_workspace_trial_listing(p_workspace_id uuid)
returns table (allowed boolean, used int, trial_limit int)
language plpgsql security definer set search_path = public
as $$
declare
  w public.workspaces%rowtype;
begin
  if auth.role() <> 'service_role' and not public.is_workspace_member(p_workspace_id) then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  select * into w from public.workspaces where id = p_workspace_id for update;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  if w.trial_listings_used >= w.trial_listings_limit then
    return query select false, w.trial_listings_used, w.trial_listings_limit;
    return;
  end if;

  update public.workspaces
    set trial_listings_used = w.trial_listings_used + 1
    where id = p_workspace_id;

  return query select true, w.trial_listings_used + 1, w.trial_listings_limit;
end;
$$;

revoke execute on function public.consume_workspace_trial_listing(uuid) from public, anon;
grant execute on function public.consume_workspace_trial_listing(uuid) to authenticated, service_role;

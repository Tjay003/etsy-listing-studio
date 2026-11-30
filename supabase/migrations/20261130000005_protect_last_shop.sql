-- Every Workspace keeps at least one Shop Profile.
--
-- 1. A trigger refuses to delete a workspace's last Shop Profile (RLS allowed
--    it, and afterwards activeShopId was "" so ingests failed). Deleting the
--    whole workspace still cascades: by the time the cascade reaches
--    shop_profiles the workspace row is gone, so the check lets it through.
-- 2. ensure_workspace creates a default Shop Profile when an existing
--    workspace has none (repairs workspaces broken before this migration).

create or replace function public.protect_last_shop_profile()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- Lock the workspace so two concurrent deletes can't each see "one other left".
  perform 1 from public.workspaces where id = old.workspace_id for update;
  if not found then
    return old; -- workspace is being deleted: cascade
  end if;

  if not exists (
    select 1 from public.shop_profiles
    where workspace_id = old.workspace_id and id <> old.id
  ) then
    raise exception 'cannot delete the last shop profile' using errcode = '23514';
  end if;
  return old;
end;
$$;

revoke execute on function public.protect_last_shop_profile() from public, anon, authenticated;

drop trigger if exists protect_last_shop_profile on public.shop_profiles;
create trigger protect_last_shop_profile
  before delete on public.shop_profiles
  for each row execute function public.protect_last_shop_profile();

create or replace function public.ensure_workspace(
  p_default_shop_name text default 'My Shop',
  p_monthly_allowance int default 0
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ws uuid;
  allowance int := case
    when auth.role() = 'service_role' then greatest(coalesce(p_monthly_allowance, 0), 0)
    else 0
  end;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select workspace_id into ws from public.workspace_members
    where user_id = uid and role = 'owner'
    order by workspace_id limit 1;
  if ws is not null then
    if not exists (select 1 from public.shop_profiles where workspace_id = ws) then
      insert into public.shop_profiles (workspace_id, shop_name) values (ws, p_default_shop_name);
    end if;
    return ws;
  end if;

  insert into public.workspaces (name, owner_id) values ('My Workspace', uid) returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, uid, 'owner');
  insert into public.credit_wallets (workspace_id, monthly_credits_remaining, monthly_credits_limit)
    values (ws, allowance, allowance);
  insert into public.shop_profiles (workspace_id, shop_name) values (ws, p_default_shop_name);

  if allowance > 0 then
    insert into public.credit_ledger (workspace_id, operator_id, action_type, provider, credits_delta, metadata)
      values (ws, uid, 'monthly_reset', 'system', allowance, jsonb_build_object('reason', 'initial_allowance'));
  end if;

  return ws;
end;
$$;

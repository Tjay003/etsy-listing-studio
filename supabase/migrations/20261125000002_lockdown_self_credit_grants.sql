-- Lock down self-serve credit top-ups and ensure_workspace initial allowance for non-service_role callers.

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

create or replace function public.topup_credits(p_workspace_id uuid, p_credits int)
returns table (monthly_credits_remaining int, topup_credits_balance int)
language plpgsql security definer set search_path = public
as $$
declare
  w public.credit_wallets%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_credits not in (500, 2000, 10000) then
    raise exception 'unknown top-up package' using errcode = '22023';
  end if;

  update public.credit_wallets
    set topup_credits_balance = credit_wallets.topup_credits_balance + p_credits, updated_at = now()
    where workspace_id = p_workspace_id
    returning * into w;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  insert into public.credit_ledger (workspace_id, operator_id, action_type, provider, credits_delta, metadata)
    values (p_workspace_id, auth.uid(), 'credit_topup', 'checkout', p_credits, jsonb_build_object('package', p_credits));

  return query select w.monthly_credits_remaining, w.topup_credits_balance;
end;
$$;

revoke execute on function public.topup_credits(uuid, int) from public, anon, authenticated;
grant execute on function public.topup_credits(uuid, int) to service_role;

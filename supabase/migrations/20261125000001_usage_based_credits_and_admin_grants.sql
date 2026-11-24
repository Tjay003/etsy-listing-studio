-- Usage-based Credit Wallet settlement, zero-start workspaces, and service_role-only admin grants.

-- 1. Zero-start workspaces by default; skip empty monthly_reset ledger row when allowance is 0.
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
  allowance int := greatest(coalesce(p_monthly_allowance, 0), 0);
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

-- 2. Expand credit_ledger.action_type to support admin_adjustment and credit_refund.
alter table public.credit_ledger
  drop constraint if exists credit_ledger_action_type_check;

alter table public.credit_ledger
  add constraint credit_ledger_action_type_check
  check (action_type in (
    'scene_generation',
    'vision_copywriting',
    'credit_topup',
    'monthly_reset',
    'admin_adjustment',
    'credit_refund'
  ));

-- 3. Post-call atomic settlement: deducts monthly first then top-up, clamped at 0.
--    Always logs the full estimated_usd_cost for admin reporting.
create or replace function public.settle_usage_credits(
  p_workspace_id uuid,
  p_credits int,
  p_action_type text,
  p_provider text default null,
  p_product_id uuid default null,
  p_estimated_usd_cost numeric default 0,
  p_metadata jsonb default '{}'::jsonb
)
returns table (
  monthly_credits_remaining int,
  topup_credits_balance int,
  actual_deducted int,
  clamped boolean
)
language plpgsql security definer set search_path = public
as $$
declare
  w public.credit_wallets%rowtype;
  available int;
  actual_deduct int;
  is_clamped boolean;
  from_monthly int;
  from_topup int;
begin
  if p_credits is null or p_credits <= 0 then
    raise exception 'credits must be positive' using errcode = '22023';
  end if;
  if p_action_type not in ('scene_generation', 'vision_copywriting') then
    raise exception 'invalid action_type for settlement' using errcode = '22023';
  end if;
  if auth.role() <> 'service_role' and not public.is_workspace_member(p_workspace_id) then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  select * into w from public.credit_wallets where workspace_id = p_workspace_id for update;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  available := w.monthly_credits_remaining + w.topup_credits_balance;
  actual_deduct := least(available, p_credits);
  is_clamped := p_credits > available;

  from_monthly := least(w.monthly_credits_remaining, actual_deduct);
  from_topup := actual_deduct - from_monthly;

  update public.credit_wallets
    set monthly_credits_remaining = w.monthly_credits_remaining - from_monthly,
        topup_credits_balance = w.topup_credits_balance - from_topup,
        updated_at = now()
    where workspace_id = p_workspace_id;

  insert into public.credit_ledger
    (workspace_id, operator_id, product_id, action_type, provider, credits_delta, estimated_usd_cost, metadata)
    values (
      p_workspace_id,
      auth.uid(),
      p_product_id,
      p_action_type,
      p_provider,
      -actual_deduct,
      coalesce(p_estimated_usd_cost, 0),
      coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
        'requested_credits', p_credits,
        'actual_deducted', actual_deduct,
        'clamped', is_clamped,
        'from_monthly', from_monthly,
        'from_topup', from_topup
      )
    );

  return query select
    w.monthly_credits_remaining - from_monthly,
    w.topup_credits_balance - from_topup,
    actual_deduct,
    is_clamped;
end;
$$;

-- 4. service_role-only manual Credit Grant / adjustment RPC.
create or replace function public.admin_adjust_credits(
  p_workspace_id uuid,
  p_credits_delta int,
  p_reason text,
  p_admin_email text,
  p_metadata jsonb default '{}'::jsonb
)
returns table (
  monthly_credits_remaining int,
  topup_credits_balance int,
  applied_delta int,
  ledger_id uuid
)
language plpgsql security definer set search_path = public
as $$
declare
  w public.credit_wallets%rowtype;
  clean_reason text := trim(coalesce(p_reason, ''));
  new_topup int;
  delta_applied int;
  new_ledger_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_credits_delta is null or p_credits_delta = 0 then
    raise exception 'credits_delta must be non-zero' using errcode = '22023';
  end if;
  if length(clean_reason) = 0 then
    raise exception 'reason is required' using errcode = '22023';
  end if;

  select * into w from public.credit_wallets where workspace_id = p_workspace_id for update;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  new_topup := greatest(0, w.topup_credits_balance + p_credits_delta);
  delta_applied := new_topup - w.topup_credits_balance;

  update public.credit_wallets
    set topup_credits_balance = new_topup,
        updated_at = now()
    where workspace_id = p_workspace_id;

  insert into public.credit_ledger
    (workspace_id, operator_id, action_type, provider, credits_delta, estimated_usd_cost, metadata)
    values (
      p_workspace_id,
      null,
      'admin_adjustment',
      'admin',
      delta_applied,
      0,
      coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
        'reason', clean_reason,
        'admin_email', coalesce(p_admin_email, ''),
        'requested_delta', p_credits_delta
      )
    )
    returning id into new_ledger_id;

  return query select
    w.monthly_credits_remaining,
    new_topup,
    delta_applied,
    new_ledger_id;
end;
$$;

revoke execute on function public.settle_usage_credits(uuid, int, text, text, uuid, numeric, jsonb) from public, anon;
grant execute on function public.settle_usage_credits(uuid, int, text, text, uuid, numeric, jsonb) to authenticated, service_role;

revoke execute on function public.admin_adjust_credits(uuid, int, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_adjust_credits(uuid, int, text, text, jsonb) to service_role;

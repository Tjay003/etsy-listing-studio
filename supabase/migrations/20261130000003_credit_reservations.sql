-- Credit reservations: hold credits before a paid AI call, settle the actual
-- amount afterwards. Parallel calls can no longer spend more than the Credit
-- Wallet holds, because each call must reserve its estimate first.
--
--   reserve_credits     locks the wallet row, raises 'insufficient credits'
--                       when (available - active reservations) < p_credits,
--                       returns the reservation id.
--   settle_reservation  deducts the actual amount (same ledger shape as
--                       settle_usage_credits) and closes the reservation.
--                       p_actual_credits = 0 just releases it (no ledger row).
--
-- A reservation counts as active while settled_at is null and expires_at is in
-- the future (10 minutes after it was made).

create table if not exists public.credit_reservations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  credits int not null check (credits > 0),
  action_type text not null check (action_type in ('scene_generation', 'vision_copywriting')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  settled_at timestamptz
);

create index if not exists credit_reservations_active_idx
  on public.credit_reservations (workspace_id, expires_at)
  where settled_at is null;

alter table public.credit_reservations enable row level security;

drop policy if exists credit_reservations_member_select on public.credit_reservations;
create policy credit_reservations_member_select on public.credit_reservations
  for select using (public.is_workspace_member(workspace_id));

create or replace function public.reserve_credits(
  p_workspace_id uuid,
  p_credits int,
  p_action_type text
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  w public.credit_wallets%rowtype;
  held int;
  new_id uuid;
begin
  if p_credits is null or p_credits <= 0 then
    raise exception 'credits must be positive' using errcode = '22023';
  end if;
  if p_action_type not in ('scene_generation', 'vision_copywriting') then
    raise exception 'invalid action_type for reservation' using errcode = '22023';
  end if;
  if auth.role() <> 'service_role' and not public.is_workspace_member(p_workspace_id) then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  select * into w from public.credit_wallets where workspace_id = p_workspace_id for update;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  select coalesce(sum(credits), 0) into held
    from public.credit_reservations
    where workspace_id = p_workspace_id
      and settled_at is null
      and expires_at > now();

  if w.monthly_credits_remaining + w.topup_credits_balance - held < p_credits then
    raise exception 'insufficient credits' using errcode = 'P0001';
  end if;

  insert into public.credit_reservations (workspace_id, credits, action_type)
    values (p_workspace_id, p_credits, p_action_type)
    returning id into new_id;

  return new_id;
end;
$$;

create or replace function public.settle_reservation(
  p_reservation_id uuid,
  p_actual_credits int,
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
  r public.credit_reservations%rowtype;
  w public.credit_wallets%rowtype;
  held_by_others int;
  spendable int;
  requested int := greatest(coalesce(p_actual_credits, 0), 0);
  actual_deduct int;
  is_clamped boolean;
  from_monthly int;
  from_topup int;
begin
  select * into r from public.credit_reservations where id = p_reservation_id for update;
  if not found
     or (auth.role() <> 'service_role' and not public.is_workspace_member(r.workspace_id)) then
    raise exception 'reservation not found' using errcode = 'P0002';
  end if;
  if r.settled_at is not null then
    raise exception 'reservation already settled' using errcode = '55000';
  end if;

  select * into w from public.credit_wallets where workspace_id = r.workspace_id for update;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  -- Never eat into credits other in-flight calls have reserved.
  select coalesce(sum(credits), 0) into held_by_others
    from public.credit_reservations
    where workspace_id = r.workspace_id
      and id <> r.id
      and settled_at is null
      and expires_at > now();

  spendable := greatest(0, w.monthly_credits_remaining + w.topup_credits_balance - held_by_others);
  actual_deduct := least(spendable, requested);
  is_clamped := requested > actual_deduct;
  from_monthly := least(w.monthly_credits_remaining, actual_deduct);
  from_topup := actual_deduct - from_monthly;

  update public.credit_reservations set settled_at = now() where id = r.id;

  if requested > 0 then
    update public.credit_wallets
      set monthly_credits_remaining = w.monthly_credits_remaining - from_monthly,
          topup_credits_balance = w.topup_credits_balance - from_topup,
          updated_at = now()
      where workspace_id = r.workspace_id;

    insert into public.credit_ledger
      (workspace_id, operator_id, product_id, action_type, provider, credits_delta, estimated_usd_cost, metadata)
      values (
        r.workspace_id,
        auth.uid(),
        p_product_id,
        r.action_type,
        p_provider,
        -actual_deduct,
        coalesce(p_estimated_usd_cost, 0),
        coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
          'requested_credits', requested,
          'actual_deducted', actual_deduct,
          'clamped', is_clamped,
          'from_monthly', from_monthly,
          'from_topup', from_topup,
          'reservation_id', r.id,
          'reserved_credits', r.credits
        )
      );
  end if;

  return query select
    w.monthly_credits_remaining - from_monthly,
    w.topup_credits_balance - from_topup,
    actual_deduct,
    is_clamped;
end;
$$;

revoke execute on function public.reserve_credits(uuid, int, text) from public, anon;
grant execute on function public.reserve_credits(uuid, int, text) to authenticated, service_role;

revoke execute on function public.settle_reservation(uuid, int, text, uuid, numeric, jsonb) from public, anon;
grant execute on function public.settle_reservation(uuid, int, text, uuid, numeric, jsonb) to authenticated, service_role;

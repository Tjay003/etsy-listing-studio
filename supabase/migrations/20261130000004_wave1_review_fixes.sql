-- Wave 1 review fixes.
--
-- 1. settle_reservation is server-only (service_role). A member could read a
--    reservation id (credit_reservations select policy) and release it at 0
--    while a Cloud call ran; the server's later settle then failed and the paid
--    call was never charged. reserve_credits stays callable by members (a hold
--    only blocks their own workspace's credits and lapses after 10 minutes) and
--    now records who reserved, so the ledger row keeps the Operator even though
--    the server settles with service_role.
--    A settle that finds the reservation released (settled at 0 credits) still
--    charges; only a reservation that was already charged is refused.
--
-- 2. complete_scene_prompt_job: one transaction that locks the job, saves the
--    scene prompt pack and marks the job completed (mirrors
--    complete_copywriting_job). A completed job returns its existing pack.

alter table public.credit_reservations
  add column if not exists operator_id uuid default auth.uid(),
  add column if not exists settled_credits int;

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
  is_late boolean;
  from_monthly int;
  from_topup int;
begin
  if auth.role() <> 'service_role' then
    raise exception 'permission denied for settle_reservation' using errcode = '42501';
  end if;

  select * into r from public.credit_reservations where id = p_reservation_id for update;
  if not found then
    raise exception 'reservation not found' using errcode = 'P0002';
  end if;

  select * into w from public.credit_wallets where workspace_id = r.workspace_id for update;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  is_late := r.settled_at is not null;
  if is_late then
    -- Already charged (or settled before settled_credits existed): never charge twice.
    if coalesce(r.settled_credits, -1) <> 0 then
      raise exception 'reservation already settled' using errcode = '55000';
    end if;
    -- Released at 0 earlier: a second release is a no-op.
    if requested = 0 then
      return query select w.monthly_credits_remaining, w.topup_credits_balance, 0, false;
      return;
    end if;
    -- Released, but the call did run: charge it below.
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

  update public.credit_reservations
    set settled_at = now(),
        settled_credits = actual_deduct
    where id = r.id;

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
        coalesce(r.operator_id, auth.uid()),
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
          'reserved_credits', r.credits,
          'late_settle', is_late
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

revoke execute on function public.settle_reservation(uuid, int, text, uuid, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.settle_reservation(uuid, int, text, uuid, numeric, jsonb) to service_role;

create or replace function public.complete_scene_prompt_job(
  p_job_id uuid,
  p_pack jsonb,
  p_progress_message text default 'I2I prompt pack saved.'
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_job public.jobs%rowtype;
  v_pack public.scene_prompt_packs%rowtype;
begin
  select * into v_job from public.jobs where id = p_job_id for update;

  if not found
     or (auth.role() <> 'service_role' and not public.is_workspace_member(v_job.workspace_id)) then
    raise exception 'job not found' using errcode = 'P0002';
  end if;

  if v_job.status = 'completed' then
    select * into v_pack
      from public.scene_prompt_packs
      where job_id = v_job.id
      order by created_at desc
      limit 1;
    return jsonb_build_object(
      'outcome', 'already_completed',
      'status', v_job.status,
      'pack', case when v_pack.id is null then null else to_jsonb(v_pack) end,
      'job', to_jsonb(v_job)
    );
  end if;

  if v_job.status <> 'processing' or v_job.kind <> 'scene.prompts' then
    return jsonb_build_object(
      'outcome', 'conflict',
      'status', v_job.status,
      'pack', null,
      'job', to_jsonb(v_job)
    );
  end if;

  insert into public.scene_prompt_packs (
    workspace_id, product_id, job_id, analysis, flow_prompt, flow_reference_image_id, prompts
  ) values (
    v_job.workspace_id,
    v_job.product_id,
    v_job.id,
    case when jsonb_typeof(p_pack->'analysis') = 'object' then p_pack->'analysis' else null end,
    coalesce(p_pack->>'flow_prompt', ''),
    nullif(p_pack->>'flow_reference_image_id', '')::uuid,
    case when jsonb_typeof(p_pack->'prompts') = 'array' then p_pack->'prompts' else '[]'::jsonb end
  )
  returning * into v_pack;

  update public.jobs
    set status = 'completed',
        finished_at = now(),
        progress_stage = 'completed',
        progress_percent = 100,
        progress_message = coalesce(nullif(p_progress_message, ''), 'I2I prompt pack saved.'),
        updated_at = now()
    where id = v_job.id
    returning * into v_job;

  return jsonb_build_object(
    'outcome', 'completed',
    'status', v_job.status,
    'pack', to_jsonb(v_pack),
    'job', to_jsonb(v_job)
  );
end;
$$;

revoke execute on function public.complete_scene_prompt_job(uuid, jsonb, text) from public, anon;
grant execute on function public.complete_scene_prompt_job(uuid, jsonb, text) to authenticated, service_role;

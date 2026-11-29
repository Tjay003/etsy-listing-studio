-- Atomic copywriting job completion. One transaction:
--   1. lock the job row; a completed job returns its existing Listing Draft
--      (idempotent worker retry), any other non-processing status is a conflict;
--   2. lock the Source Product row and allocate the next draft version
--      (coalesce(max(version), 0) + 1), so concurrent completes never collide
--      on unique(product_id, version);
--   3. insert the Listing Draft and mark the job completed.
-- Returns jsonb { outcome: 'completed' | 'already_completed' | 'conflict',
--                 status, draft, job }.
-- The draft payload is validated by the app (validateCopywritingDraft) first.

create or replace function public.complete_copywriting_job(p_job_id uuid, p_draft jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_job public.jobs%rowtype;
  v_draft public.listing_drafts%rowtype;
  v_version int;
begin
  select * into v_job from public.jobs where id = p_job_id for update;

  if not found
     or (auth.role() <> 'service_role' and not public.is_workspace_member(v_job.workspace_id)) then
    raise exception 'job not found' using errcode = 'P0002';
  end if;

  if v_job.status = 'completed' then
    select * into v_draft
      from public.listing_drafts
      where job_id = v_job.id
      order by version desc
      limit 1;
    return jsonb_build_object(
      'outcome', 'already_completed',
      'status', v_job.status,
      'draft', case when v_draft.id is null then null else to_jsonb(v_draft) end,
      'job', to_jsonb(v_job)
    );
  end if;

  if v_job.status <> 'processing' or v_job.kind not in ('copywriting.create', 'copywriting.tweak') then
    return jsonb_build_object(
      'outcome', 'conflict',
      'status', v_job.status,
      'draft', null,
      'job', to_jsonb(v_job)
    );
  end if;

  perform 1 from public.source_products where id = v_job.product_id for update;

  select coalesce(max(version), 0) + 1 into v_version
    from public.listing_drafts
    where product_id = v_job.product_id;

  insert into public.listing_drafts (
    product_id, workspace_id, job_id, version, parent_draft_id,
    title, description, tags, category,
    evidence, inspected_images, conflicts, omitted_fields, warnings,
    validation_issues, review_status, review_note
  ) values (
    v_job.product_id, v_job.workspace_id, v_job.id, v_version, v_job.parent_draft_id,
    coalesce(p_draft->>'title', ''),
    coalesce(p_draft->>'description', ''),
    coalesce(array(select jsonb_array_elements_text(coalesce(p_draft->'tags', '[]'::jsonb))), '{}'),
    coalesce(p_draft->>'category', ''),
    coalesce(p_draft->'evidence', '[]'::jsonb),
    coalesce(p_draft->'inspected_images', '[]'::jsonb),
    coalesce(array(select jsonb_array_elements_text(coalesce(p_draft->'conflicts', '[]'::jsonb))), '{}'),
    coalesce(array(select jsonb_array_elements_text(coalesce(p_draft->'omitted_fields', '[]'::jsonb))), '{}'),
    coalesce(p_draft->'warnings', '[]'::jsonb),
    coalesce(p_draft->'validation_issues', '[]'::jsonb),
    'needs_review',
    coalesce(p_draft->>'review_note', '')
  )
  returning * into v_draft;

  update public.jobs
    set status = 'completed',
        finished_at = now(),
        progress_stage = 'completed',
        progress_percent = 100,
        progress_message = 'Listing version saved.',
        updated_at = now()
    where id = v_job.id
    returning * into v_job;

  return jsonb_build_object(
    'outcome', 'completed',
    'status', v_job.status,
    'draft', to_jsonb(v_draft),
    'job', to_jsonb(v_job)
  );
end;
$$;

revoke execute on function public.complete_copywriting_job(uuid, jsonb) from public, anon;
grant execute on function public.complete_copywriting_job(uuid, jsonb) to authenticated, service_role;

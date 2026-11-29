-- Job lease: jobs.updated_at is the heartbeat. A processing job with no
-- heartbeat for 15 minutes is stale (the worker CLI timeout is 10 minutes).
-- reclaim_stale_jobs() re-queues stale worker jobs (up to 2 claims in total)
-- and fails stale Cloud (direct_api) jobs, which run in-request and cannot be
-- resumed by a worker.

alter table public.jobs
  add column if not exists attempts int not null default 0 check (attempts >= 0),
  add column if not exists executor text not null default 'worker'
    check (executor in ('worker', 'direct_api'));

create index if not exists jobs_processing_updated_idx
  on public.jobs (updated_at)
  where status = 'processing';

-- p_workspace_id null = every workspace (service_role only, used by a worker
-- that is not pinned to one workspace).
create or replace function public.reclaim_stale_jobs(p_workspace_id uuid)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_cutoff timestamptz := now() - interval '15 minutes';
  v_requeued int := 0;
  v_failed int := 0;
begin
  if auth.role() <> 'service_role' then
    if p_workspace_id is null or not public.is_workspace_member(p_workspace_id) then
      raise exception 'workspace not found' using errcode = '42501';
    end if;
  end if;

  update public.jobs
    set status = 'queued',
        started_at = null,
        progress_stage = 'queued',
        progress_percent = 0,
        progress_message = 'Worker stopped responding; re-queued.',
        updated_at = now()
    where status = 'processing'
      and updated_at < v_cutoff
      and executor = 'worker'
      and kind in ('copywriting.create', 'copywriting.tweak', 'scene.prompts')
      and attempts < 2
      and (p_workspace_id is null or workspace_id = p_workspace_id);
  get diagnostics v_requeued = row_count;

  update public.jobs
    set status = 'failed',
        error = case when executor = 'direct_api'
                     then 'Cloud job stopped responding'
                     else 'Worker stopped responding' end,
        progress_message = case when executor = 'direct_api'
                     then 'Cloud job stopped responding.'
                     else 'Worker stopped responding.' end,
        finished_at = now(),
        updated_at = now()
    where status = 'processing'
      and updated_at < v_cutoff
      and (p_workspace_id is null or workspace_id = p_workspace_id);
  get diagnostics v_failed = row_count;

  return v_requeued + v_failed;
end;
$$;

revoke execute on function public.reclaim_stale_jobs(uuid) from public, anon;
grant execute on function public.reclaim_stale_jobs(uuid) to authenticated, service_role;

-- Storage Quota 01: per-Workspace storage usage counter and service_role-only counter RPCs.
-- Additive only. Operators may read their own Workspace's row; only service_role can change it.

create table if not exists public.workspace_storage_usage (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  bytes_used bigint not null default 0 check (bytes_used >= 0),
  object_count integer not null default 0 check (object_count >= 0),
  reconciled_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.workspace_storage_usage enable row level security;

drop policy if exists workspace_storage_usage_select on public.workspace_storage_usage;
create policy workspace_storage_usage_select on public.workspace_storage_usage
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

-- Atomic quota gate: adds the bytes only when both the Workspace quota and the bucket ceiling allow it.
create or replace function public.try_add_workspace_storage(
  p_workspace_id uuid,
  p_bytes bigint,
  p_objects int,
  p_quota_bytes bigint,
  p_bucket_max_bytes bigint,
  p_bucket_max_objects int
)
returns table (
  allowed boolean,
  reason text,
  workspace_bytes bigint,
  bucket_bytes bigint,
  bucket_objects bigint
)
language plpgsql security definer set search_path = public
as $$
declare
  current_bytes bigint;
  total_bytes bigint;
  total_objects bigint;
begin
  if auth.role() <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_bytes is null or p_bytes < 0 or p_objects is null or p_objects < 0 then
    raise exception 'bytes and objects must be non-negative' using errcode = '22023';
  end if;

  insert into public.workspace_storage_usage (workspace_id)
    values (p_workspace_id)
    on conflict (workspace_id) do nothing;

  select u.bytes_used into current_bytes
    from public.workspace_storage_usage u
    where u.workspace_id = p_workspace_id
    for update;

  select coalesce(sum(u.bytes_used), 0), coalesce(sum(u.object_count), 0)
    into total_bytes, total_objects
    from public.workspace_storage_usage u;

  if current_bytes + p_bytes > p_quota_bytes then
    return query select false, 'workspace_quota'::text, current_bytes, total_bytes, total_objects;
    return;
  end if;

  if total_bytes + p_bytes > p_bucket_max_bytes or total_objects + p_objects > p_bucket_max_objects then
    return query select false, 'bucket_ceiling'::text, current_bytes, total_bytes, total_objects;
    return;
  end if;

  update public.workspace_storage_usage u
    set bytes_used = u.bytes_used + p_bytes,
        object_count = u.object_count + p_objects,
        updated_at = now()
    where u.workspace_id = p_workspace_id;

  return query select true, null::text, current_bytes + p_bytes, total_bytes + p_bytes, total_objects + p_objects;
end;
$$;

-- Decrement after a delete or a failed upload. Clamps at 0.
create or replace function public.subtract_workspace_storage(
  p_workspace_id uuid,
  p_bytes bigint,
  p_objects int
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_bytes is null or p_bytes < 0 or p_objects is null or p_objects < 0 then
    raise exception 'bytes and objects must be non-negative' using errcode = '22023';
  end if;

  insert into public.workspace_storage_usage (workspace_id)
    values (p_workspace_id)
    on conflict (workspace_id) do nothing;

  update public.workspace_storage_usage u
    set bytes_used = greatest(0, u.bytes_used - p_bytes),
        object_count = greatest(0, u.object_count - p_objects),
        updated_at = now()
    where u.workspace_id = p_workspace_id;
end;
$$;

revoke execute on function public.try_add_workspace_storage(uuid, bigint, int, bigint, bigint, int) from public, anon, authenticated;
grant execute on function public.try_add_workspace_storage(uuid, bigint, int, bigint, bigint, int) to service_role;

revoke execute on function public.subtract_workspace_storage(uuid, bigint, int) from public, anon, authenticated;
grant execute on function public.subtract_workspace_storage(uuid, bigint, int) to service_role;

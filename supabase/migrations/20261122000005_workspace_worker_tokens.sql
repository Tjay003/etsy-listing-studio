-- Scoped Workspace Worker Tokens for remote HTTP cli_queue workers

create table public.workspace_worker_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  label text not null default 'Local CLI Worker',
  token_hash text not null unique,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index workspace_worker_tokens_workspace_idx
  on public.workspace_worker_tokens (workspace_id);

alter table public.workspace_worker_tokens enable row level security;

create policy workspace_worker_tokens_owner_all on public.workspace_worker_tokens
  for all to authenticated
  using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));

grant select, insert, update, delete on public.workspace_worker_tokens to authenticated, service_role;

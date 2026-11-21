-- Free Image-to-Image Prompt Pack & Batch Scrub Drop-Back

alter table public.jobs drop constraint if exists jobs_kind_check;
alter table public.jobs
  add constraint jobs_kind_check
  check (kind in ('copywriting.create', 'copywriting.tweak', 'scene.generate', 'scene.prompts'));

create table public.scene_prompt_packs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid not null references public.source_products(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete set null,
  flow_prompt text not null,
  flow_reference_image_id uuid references public.product_images(id) on delete set null,
  prompts jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index scene_prompt_packs_product_idx on public.scene_prompt_packs (product_id);
create index scene_prompt_packs_workspace_idx on public.scene_prompt_packs (workspace_id);

alter table public.scene_prompt_packs enable row level security;

create policy scene_prompt_packs_all on public.scene_prompt_packs
  for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

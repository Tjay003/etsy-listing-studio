-- Etsy Listing Studio: multi-tenant core schema (all spec tables) with RLS.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tenancy
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users (id) on delete cascade,
  copywriting_mode text not null default 'cli_queue' check (copywriting_mode in ('cli_queue', 'direct_api')),
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'operator' check (role in ('owner', 'operator')),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members (user_id);

-- Membership helpers are SECURITY DEFINER so RLS policies can use them
-- without recursing into workspace_members' own policies.
create function public.is_workspace_member(ws uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = ws and user_id = auth.uid()
  );
$$;

create function public.is_workspace_owner(ws uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = ws and user_id = auth.uid() and role = 'owner'
  );
$$;

-- ---------------------------------------------------------------- credits
create table public.credit_wallets (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  monthly_credits_remaining int not null default 0 check (monthly_credits_remaining >= 0),
  monthly_credits_limit int not null default 0 check (monthly_credits_limit >= 0),
  topup_credits_balance int not null default 0 check (topup_credits_balance >= 0),
  billing_cycle_anchor timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.shop_profiles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  shop_name text not null,
  tagline text not null default '',
  brand_profile text not null default '',
  voice text not null default '',
  description_structure text not null default '',
  formatting_rules text not null default '',
  seo_rules text not null default '',
  banned_language text not null default '',
  policy_footer text not null default '',
  require_policy_footer boolean not null default false,
  google_sheets_webhook_url text not null default '',
  next_item_number int not null default 1 check (next_item_number >= 1),
  created_at timestamptz not null default now()
);
create index shop_profiles_workspace_idx on public.shop_profiles (workspace_id);

create table public.source_products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  shop_profile_id uuid not null references public.shop_profiles (id) on delete cascade,
  item_number int not null,
  source_key text not null,
  source_url text,
  source_product_id text,
  source_domain text,
  title text not null default '',
  supplier_price text,
  quotation_price text,
  specs jsonb not null default '{}'::jsonb,
  description_text text not null default '',
  reference_image_id uuid,
  notes text not null default '',
  status text not null default 'draft' check (status in ('draft', 'approved', 'published', 'archived', 'rejected')),
  edited_photos_ready boolean not null default false,
  last_synced_at timestamptz,
  trashed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (shop_profile_id, item_number),
  unique (shop_profile_id, source_key)
);
create index source_products_workspace_idx on public.source_products (workspace_id);

create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.source_products (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  role text not null check (role in ('main', 'variation', 'description')),
  sort_index int not null default 0,
  storage_kind text not null check (storage_kind in ('remote_cdn', 'r2')),
  remote_url text,
  r2_key text,
  variation_name text
);
create index product_images_product_idx on public.product_images (product_id);
create index product_images_workspace_idx on public.product_images (workspace_id);

create table public.scene_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.source_products (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source_image_id uuid,
  provider text not null check (provider in ('openai-gpt-image', 'google-nanobanana')),
  model_id text not null,
  preset_key text,
  prompt text not null default '',
  strict_product_lock boolean not null default false,
  r2_key text not null,
  public_url text not null,
  width int,
  height int,
  format text check (format in ('jpeg', 'png', 'webp')),
  scrub_audit jsonb not null default '{}'::jsonb,
  approved boolean not null default false,
  created_at timestamptz not null default now()
);
create index scene_variants_product_idx on public.scene_variants (product_id);
create index scene_variants_workspace_idx on public.scene_variants (workspace_id);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  product_id uuid references public.source_products (id) on delete cascade,
  kind text not null check (kind in ('copywriting.create', 'copywriting.tweak', 'scene.generate')),
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  instruction text,
  target_fields text[] not null default '{}',
  parent_draft_id uuid,
  progress_stage text,
  progress_percent int not null default 0,
  progress_message text,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index jobs_workspace_status_idx on public.jobs (workspace_id, status);

create table public.listing_drafts (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.source_products (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  job_id uuid references public.jobs (id) on delete set null,
  version int not null,
  parent_draft_id uuid,
  title text not null default '',
  description text not null default '',
  tags text[] not null default '{}',
  category text not null default '',
  evidence jsonb not null default '[]'::jsonb,
  inspected_images jsonb not null default '[]'::jsonb,
  conflicts text[] not null default '{}',
  omitted_fields text[] not null default '{}',
  warnings jsonb not null default '[]'::jsonb,
  validation_issues jsonb not null default '[]'::jsonb,
  review_status text not null default 'needs_review' check (review_status in ('needs_review', 'approved', 'rejected')),
  review_note text not null default '',
  created_at timestamptz not null default now(),
  unique (product_id, version)
);
create index listing_drafts_workspace_idx on public.listing_drafts (workspace_id);

create table public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  operator_id uuid references auth.users (id) on delete set null,
  product_id uuid references public.source_products (id) on delete set null,
  action_type text not null check (action_type in ('scene_generation', 'vision_copywriting', 'credit_topup', 'monthly_reset')),
  provider text,
  credits_delta int not null,
  estimated_usd_cost numeric(10, 4) not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index credit_ledger_workspace_idx on public.credit_ledger (workspace_id, created_at desc);

-- The ledger is append-only, even for privileged roles.
create function public.credit_ledger_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'credit_ledger is immutable';
end;
$$;
create trigger credit_ledger_no_update
  before update or delete on public.credit_ledger
  for each row execute function public.credit_ledger_immutable();

-- -------------------------------------------------------------------- RLS
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.credit_wallets enable row level security;
alter table public.credit_ledger enable row level security;
alter table public.shop_profiles enable row level security;
alter table public.source_products enable row level security;
alter table public.product_images enable row level security;
alter table public.scene_variants enable row level security;
alter table public.listing_drafts enable row level security;
alter table public.jobs enable row level security;

-- Workspaces: members read; only owners rename / switch copywriting mode.
-- Creation goes through ensure_workspace() (SECURITY DEFINER).
create policy workspaces_select on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));
create policy workspaces_update on public.workspaces
  for update to authenticated using (public.is_workspace_owner(id)) with check (public.is_workspace_owner(id));

create policy workspace_members_select on public.workspace_members
  for select to authenticated using (user_id = auth.uid() or public.is_workspace_member(workspace_id));

-- Wallet and ledger are read-only for clients; mutation only via the
-- deduct_credits / topup_credits RPCs.
create policy credit_wallets_select on public.credit_wallets
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy credit_ledger_select on public.credit_ledger
  for select to authenticated using (public.is_workspace_member(workspace_id));

-- Tenant-owned tables: full CRUD for workspace members.
create policy shop_profiles_all on public.shop_profiles
  for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy source_products_all on public.source_products
  for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy product_images_all on public.product_images
  for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy scene_variants_all on public.scene_variants
  for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy listing_drafts_all on public.listing_drafts
  for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy jobs_all on public.jobs
  for all to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));

-- Column-level hardening: clients may only update these workspace columns,
-- and can never write wallet/ledger/membership rows directly.
revoke insert, update, delete on public.workspaces from authenticated, anon;
grant update (name, copywriting_mode) on public.workspaces to authenticated;
revoke insert, update, delete on public.workspace_members from authenticated, anon;
revoke insert, update, delete on public.credit_wallets from authenticated, anon;
revoke insert, update, delete on public.credit_ledger from authenticated, anon;
revoke all on all tables in schema public from anon;

-- --------------------------------------------------------------- functions
-- Idempotent first-login provisioning for the calling user.
create function public.ensure_workspace(p_default_shop_name text default 'My Shop', p_monthly_allowance int default 500)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ws uuid;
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
    values (ws, p_monthly_allowance, p_monthly_allowance);
  insert into public.shop_profiles (workspace_id, shop_name) values (ws, p_default_shop_name);
  insert into public.credit_ledger (workspace_id, operator_id, action_type, provider, credits_delta, metadata)
    values (ws, uid, 'monthly_reset', 'system', p_monthly_allowance, jsonb_build_object('reason', 'initial_allowance'));
  return ws;
end;
$$;

-- Atomic deduction: monthly credits first, then top-up credits.
-- Callable by workspace members or the service role (CLI/background workers).
create function public.deduct_credits(
  p_workspace_id uuid,
  p_amount int,
  p_action_type text,
  p_provider text default null,
  p_product_id uuid default null,
  p_estimated_usd_cost numeric default 0,
  p_metadata jsonb default '{}'::jsonb
)
returns table (monthly_credits_remaining int, topup_credits_balance int)
language plpgsql security definer set search_path = public
as $$
declare
  w public.credit_wallets%rowtype;
  from_monthly int;
  from_topup int;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;
  if p_action_type not in ('scene_generation', 'vision_copywriting') then
    raise exception 'invalid action_type for deduction' using errcode = '22023';
  end if;
  if auth.role() <> 'service_role' and not public.is_workspace_member(p_workspace_id) then
    raise exception 'workspace not found' using errcode = '42501';
  end if;

  select * into w from public.credit_wallets where workspace_id = p_workspace_id for update;
  if not found then
    raise exception 'workspace not found' using errcode = '42501';
  end if;
  if w.monthly_credits_remaining + w.topup_credits_balance < p_amount then
    raise exception 'insufficient credits' using errcode = 'P0001';
  end if;

  from_monthly := least(w.monthly_credits_remaining, p_amount);
  from_topup := p_amount - from_monthly;

  update public.credit_wallets
    set monthly_credits_remaining = w.monthly_credits_remaining - from_monthly,
        topup_credits_balance = w.topup_credits_balance - from_topup,
        updated_at = now()
    where workspace_id = p_workspace_id;

  insert into public.credit_ledger
    (workspace_id, operator_id, product_id, action_type, provider, credits_delta, estimated_usd_cost, metadata)
    values (p_workspace_id, auth.uid(), p_product_id, p_action_type, p_provider, -p_amount, p_estimated_usd_cost,
            p_metadata || jsonb_build_object('from_monthly', from_monthly, 'from_topup', from_topup));

  return query select w.monthly_credits_remaining - from_monthly, w.topup_credits_balance - from_topup;
end;
$$;

-- One-click top-up packages. Prices are placeholders; payment is out of scope.
create function public.topup_credits(p_workspace_id uuid, p_credits int)
returns table (monthly_credits_remaining int, topup_credits_balance int)
language plpgsql security definer set search_path = public
as $$
declare
  w public.credit_wallets%rowtype;
begin
  if p_credits not in (500, 2000, 10000) then
    raise exception 'unknown top-up package' using errcode = '22023';
  end if;
  if auth.role() <> 'service_role' and not public.is_workspace_member(p_workspace_id) then
    raise exception 'workspace not found' using errcode = '42501';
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

-- Creating a Shop Profile reserves nothing; item numbers advance atomically.
create function public.next_item_number(p_shop_profile_id uuid)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  n int;
  ws uuid;
begin
  select workspace_id into ws from public.shop_profiles where id = p_shop_profile_id;
  if ws is null or (auth.role() <> 'service_role' and not public.is_workspace_member(ws)) then
    raise exception 'shop profile not found' using errcode = '42501';
  end if;
  update public.shop_profiles set next_item_number = next_item_number + 1
    where id = p_shop_profile_id returning next_item_number - 1 into n;
  return n;
end;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_workspace_member(uuid), public.is_workspace_owner(uuid),
  public.ensure_workspace(text, int),
  public.deduct_credits(uuid, int, text, text, uuid, numeric, jsonb),
  public.topup_credits(uuid, int),
  public.next_item_number(uuid)
  to authenticated, service_role;

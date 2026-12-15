-- Workspace-wide product lineage for cross-shop scaling
alter table public.source_products
  add column if not exists product_group_id uuid,
  add column if not exists cloned_from_product_id uuid references public.source_products (id) on delete set null;

create index if not exists source_products_workspace_group_idx
  on public.source_products (workspace_id, product_group_id)
  where product_group_id is not null;

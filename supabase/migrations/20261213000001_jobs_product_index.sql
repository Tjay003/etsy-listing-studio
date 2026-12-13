-- Catalog and Studio read each product's latest job as an embedded resource
-- (src/services/product-status-service.ts). Without this index every product
-- scans the whole jobs table.
create index if not exists jobs_product_created_idx
  on public.jobs (product_id, created_at desc);

-- Pin up to 5 sizing/dimension reference images per product for full-res AI zoom-in
alter table public.source_products
  add column if not exists sizing_image_ids uuid[] not null default '{}';

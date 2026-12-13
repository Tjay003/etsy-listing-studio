-- Listing Export 01: Gallery Order position and per-photo Alt Text on Scene Variants.
-- Additive only. RLS is unchanged: scene_variants_all (core_schema.sql) covers the new columns.

alter table public.scene_variants
  add column if not exists position integer,
  add column if not exists alt_text text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'scene_variants_position_positive'
      and conrelid = 'public.scene_variants'::regclass
  ) then
    alter table public.scene_variants
      add constraint scene_variants_position_positive check (position is null or position >= 1);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'scene_variants_alt_text_len'
      and conrelid = 'public.scene_variants'::regclass
  ) then
    alter table public.scene_variants
      add constraint scene_variants_alt_text_len check (alt_text is null or char_length(alt_text) <= 250);
  end if;
end
$$;

-- Backfill approved rows by created order, 1..n per product. Unapproved rows stay null.
with ranked as (
  select id, row_number() over (partition by product_id order by created_at, id) as rn
  from public.scene_variants
  where approved
)
update public.scene_variants sv
set position = ranked.rn
from ranked
where sv.id = ranked.id
  and sv.position is null;

create index if not exists scene_variants_product_position_idx
  on public.scene_variants (product_id, position);

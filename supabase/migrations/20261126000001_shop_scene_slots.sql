alter table public.shop_profiles
  add column if not exists scene_slots jsonb not null default '[]'::jsonb;

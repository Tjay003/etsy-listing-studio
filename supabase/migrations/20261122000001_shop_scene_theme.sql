-- Configurable Scene Design Theme / Inspo baseline on shop profiles

alter table public.shop_profiles
  add column if not exists scene_design_theme text not null default '';

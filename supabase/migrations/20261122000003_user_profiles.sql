-- User profiles: single-fetch Discord OAuth profile synced on login.

create table public.user_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  discord_id text,
  discord_username text,
  discord_avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

create policy user_profiles_select on public.user_profiles
  for select to authenticated using (auth.uid() = user_id);

create policy user_profiles_insert on public.user_profiles
  for insert to authenticated with check (auth.uid() = user_id);

create policy user_profiles_update on public.user_profiles
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

revoke all on public.user_profiles from anon;
grant select, insert, update on public.user_profiles to authenticated, service_role;

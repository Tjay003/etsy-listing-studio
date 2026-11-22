# 02 - Discord OAuth & `user_profiles` Single-Fetch Sync

Status: resolved

## Goal
Enable "Continue with Discord" authentication via Supabase Auth, capture the user's Discord profile once on login into `user_profiles`, and redirect authenticated users to `/catalog` when billing is disabled.

## Tasks
1. Add migration `supabase/migrations/20261122000003_user_profiles.sql`:
   - Create `public.user_profiles` (`user_id uuid primary key references auth.users(id) on delete cascade`, `discord_id text`, `discord_username text`, `discord_avatar_url text`, `created_at timestamptz`, `updated_at timestamptz`).
   - Enable RLS (`auth.uid() = user_id` for select/insert/update).
2. Add **Continue with Discord** button to `src/app/sign-in/page.tsx` calling `supabase.auth.signInWithOAuth({ provider: "discord", options: { redirectTo, scopes: "identify email" } })`.
3. Update `src/app/auth/callback/route.ts` to upsert `user_profiles` once from `user.user_metadata` (`provider_id` / `sub`, `full_name` / `name`, `avatar_url`) when Discord identity is present, and redirect to `/catalog` when `isBillingEnabled()` is `false`.
4. Update `src/app/sign-in/page.tsx` password sign-in redirect from `/credits` to `/catalog` when `isBillingEnabled()` is `false`.

## Acceptance Criteria
- Signing in via Discord creates/updates `user_profiles` once without extra Discord API calls on every page load.
- Existing Email/Password and Magic Link flows continue to work.
- Unit/integration test covers `user_profiles` upsert and redirect target.

## Answer
- Added `supabase/migrations/20261122000003_user_profiles.sql` creating `public.user_profiles` with RLS policies (`auth.uid() = user_id` for `select`, `insert`, `update`) and grants for `authenticated` and `service_role`.
- Created `src/services/user-profile-service.ts` with `extractDiscordProfileFromUser`, `syncUserProfileOnLogin`, `getUserProfile`, and `getPostSignInPath`.
- Updated `src/app/auth/callback/route.ts` to sync `user_profiles` non-fatally after `exchangeCodeForSession` and redirect via `getPostSignInPath(origin)`.
- Updated `src/app/sign-in/page.tsx` with a **Continue with Discord** OAuth button (`identify email` scopes) and changed the post-password-sign-in redirect to `/catalog`.
- Added unit tests in `tests/unit/user-profile-service.test.ts`.

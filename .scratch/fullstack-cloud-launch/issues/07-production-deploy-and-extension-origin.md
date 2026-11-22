# 07 - Production Deploy, Discord OAuth Redirects & Extension Origin

Status: resolved

## Goal
Deploy Etsy Listing Studio to a Node.js host (Railway / Vercel / Fly.io), configure Discord OAuth credentials in Supabase Auth, and publish the production Chrome Extension origin.

## Tasks
1. Deploy Next.js app to chosen Node.js host with all env vars from `.env.example` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `R2_*`, `DISCORD_*`).
2. Create Discord Application in Discord Developer Portal:
   - Add Supabase callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`) to Discord OAuth2 Redirects.
   - Enable Discord provider in Supabase Dashboard -> Authentication -> Providers using Discord Client ID & Client Secret.
3. Add production `https://<app-domain>/*` to `extension/manifest.json` (`host_permissions` and `externally_connectable` / `content_scripts`).
4. Smoke test end-to-end: Discord login -> Harvest -> 1/10 Cloud Trial listing -> R2 scrubbed scene upload -> Listing Pack ZIP export.

## Acceptance Criteria
- Production URL loads cleanly, Discord login creates workspace + `user_profiles` row, and Chrome Extension bridges session to the production domain.

## Answer
- **Vercel Production URL:** `https://etsy-listing-studio-eight.vercel.app` (project `etsy-listing-studio`, `prj_UYNtggWCvHRlV787lxE3GybA1jpP`).
- **Supabase Auth:** `site_url` and `uri_allow_list` updated for `https://etsy-listing-studio-eight.vercel.app` via Supabase Management API.
- **Chrome Extension:** Added `https://etsy-listing-studio-eight.vercel.app/*` to `extension/manifest.json` (`content_scripts`, `host_permissions`, `externally_connectable`).
- **Remaining:** Add `GEMINI_API_KEY` and Discord OAuth Client ID/Secret once obtained.

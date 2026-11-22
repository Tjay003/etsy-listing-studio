# 01 - Supabase Cloud & Cloudflare R2 Storage Provisioning

Status: resolved

## Goal
Provision the dedicated remote Supabase project (`etsy-listing-studio`, `ap-southeast-1`), apply all existing database migrations, and configure a Cloudflare R2 bucket (`etsy-listing-studio-assets`) so media storage runs on R2 instead of local `.scratch/local-storage/`.

## Tasks
1. Create dedicated Supabase project `etsy-listing-studio` in `ap-southeast-1` (Singapore).
2. Apply migrations in chronological order:
   - `supabase/migrations/20261110000001_core_schema.sql`
   - `supabase/migrations/20261121000001_scene_prompt_packs.sql`
   - `supabase/migrations/20261122000001_shop_scene_theme.sql`
   - `supabase/migrations/20261122000002_scene_prompt_analysis.sql`
3. Create Cloudflare R2 bucket `etsy-listing-studio-assets`, add 1-day incomplete multipart upload lifecycle rule, keep bucket private behind `/api/storage/[...key]` (or set `R2_PUBLIC_BASE_URL`), and configure `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, plus `$0` free-tier limits (`R2_MAX_OBJECT_BYTES=8388608`, `R2_FREE_TIER_MAX_BYTES=8589934592`, `R2_FREE_TIER_MAX_OBJECTS=25000`).
4. Verify `S3StorageService` in `src/services/storage-service.ts` uploads and serves a scrubbed test image cleanly.

## Acceptance Criteria
- Remote Supabase project is `ACTIVE_HEALTHY` with all 4 migrations applied.
- `.env.local` / production env has valid Supabase and R2 credentials documented in `.env.example`.

## Answer
- **Supabase Project:** `etsy-listing-studio` (`ilarsrfsrncnvtmanenf`, `ap-southeast-1`, Postgres 17.12). All 4 migrations applied and 11 `public` tables verified with RLS enabled.
- **Cloudflare R2:** Bucket `etsy-listing-studio-assets` created with 1-day incomplete multipart upload lifecycle rule and `$0` free-tier guards (`8 MB` per file, `8 GB` / `25,000 objects` ceiling, private `/api/storage/[...key]` proxy).
- **Local Env:** `.env.local` wired to remote Supabase + Cloudflare R2.

# Spec: Full-Stack Cloud Launch (Supabase + Cloudflare R2 + Discord Auth + Hybrid Trial/Worker)

**Feature Slug:** `fullstack-cloud-launch`  
**Status:** Drafted from Grilling Session  
**References:**
- [`docs/research/subscription-auth-and-hybrid-worker.md`](../../docs/research/subscription-auth-and-hybrid-worker.md)
- [`docs/adr/0001-supabase-for-multi-tenant-auth-db-storage.md`](../../docs/adr/0001-supabase-for-multi-tenant-auth-db-storage.md)
- [`docs/adr/0003-dual-mode-copywriting-adapter-cli-and-api.md`](../../docs/adr/0003-dual-mode-copywriting-adapter-cli-and-api.md)

---

## 1. Goal
Transition **Etsy Listing Studio** from a local-only prototype (`cli_queue` + local disk storage + Mailpit auth) into a production-ready, multi-tenant full-stack SaaS backed by **Supabase** (Auth + Postgres + RLS), **Cloudflare R2** (object storage + CDN), **Discord OAuth** (single-fetch profile + community server announcements), and a **10-listing Cloud Trial + Scoped Local Subscription Worker** execution model.

---

## 2. Locked Design Decisions

1. **Hosting Topology:**
   - **Next.js App & Sharp Pipeline:** Node.js host (Railway / Vercel / Fly.io) — required because `sharp` (metadata scrubber + 48-tile contact sheet) uses native C++/libvips bindings unsupported in standard Cloudflare Workers edge runtime.
   - **Object Storage & CDN:** **Cloudflare R2** via [`S3StorageService`](../../src/services/storage-service.ts) (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_BASE_URL`).
   - **Database & Auth:** Dedicated **Supabase** project (`etsy-listing-studio`, region `ap-southeast-1`).

2. **Authentication & Community (Discord-First):**
   - Add **Continue with Discord** (Supabase Discord OAuth, `identify email` scopes) on [`src/app/sign-in/page.tsx`](../../src/app/sign-in/page.tsx) alongside existing Email/Password & Magic Link.
   - Persist the user's Discord profile **once on login** into `user_profiles` (`discord_id`, `discord_username`, `discord_avatar_url`) in [`src/app/auth/callback/route.ts`](../../src/app/auth/callback/route.ts).
   - Redirect post-sign-in to `/catalog` instead of `/credits` when `BILLING_ENABLED=false`.
   - Optional env-flagged Discord server integration (`DISCORD_GUILD_ID`, `DISCORD_INVITE_URL`, `DISCORD_ANNOUNCEMENT_WEBHOOK_URL`) for community links and system announcements.

3. **AI Execution & Quota Model (No User BYOK UI):**
   - **No user API key entry UI** for now.
   - **10-Listing Cloud Trial (`direct_api`):** New workspaces start in `direct_api` mode (or can toggle to it) with a `10`-listing trial cap powered by the platform `GEMINI_API_KEY` (funded by owner's Google AI Pro $10/mo credits). Once `trial_listings_used >= trial_listings_limit`, cloud `direct_api` returns a clear `TrialQuotaExceededError` guiding the user to switch to the Local Subscription Worker (`cli_queue`).
   - **Local Subscription Worker (`cli_queue` over HTTP):** Users with their own **Antigravity (`agy`)** or **Claude (`claude`)** subscription generate a scoped **Workspace Worker Token** (`els_wk_...`) in `/settings` and run the worker locally over HTTPS against `/api/workspaces/[workspaceId]/jobs/...` — zero `SUPABASE_SERVICE_ROLE_KEY` required, 100% ToS-compliant.

4. **Billing:**
   - Launch in **Billing-Free Beta (`BILLING_ENABLED=false`)**. Stripe checkout/top-ups remain deferred to a post-launch ticket.

---

## 3. Database Schema Additions (Planned Migrations)

1. **`user_profiles`**:
   - `user_id uuid primary key references auth.users(id) on delete cascade`
   - `discord_id text`
   - `discord_username text`
   - `discord_avatar_url text`
   - `created_at timestamptz default now()`
   - `updated_at timestamptz default now()`
   - RLS: users can `select` / `update` their own row (`auth.uid() = user_id`).

2. **`workspaces` Trial Columns**:
   - `trial_listings_used integer not null default 0`
   - `trial_listings_limit integer not null default 10`
   - Atomic increment RPC `consume_workspace_trial_listing(p_workspace_id uuid)` returning boolean.

3. **`workspace_worker_tokens`**:
   - `id uuid primary key default gen_random_uuid()`
   - `workspace_id uuid not null references workspaces(id) on delete cascade`
   - `label text not null`
   - `token_hash text not null unique` (SHA-256 of `els_wk_...`)
   - `last_used_at timestamptz`
   - `revoked_at timestamptz`
   - `created_at timestamptz default now()`
   - RLS: workspace owner only.

---

## 4. Ticket Index (`.scratch/fullstack-cloud-launch/issues/`)

| # | Slug | Status | Summary |
| :--- | :--- | :--- | :--- |
| `01` | `supabase-cloud-and-r2-storage-provisioning` | `ready-for-agent` | Provision dedicated Supabase project, apply migrations, configure Cloudflare R2 & `.env.example` |
| `02` | `discord-oauth-and-user-profiles-table` | `ready-for-agent` | `user_profiles` table, Discord OAuth button, single-fetch profile sync, `/catalog` post-login redirect |
| `03` | `cloud-trial-quota-10-listings-direct-api` | `ready-for-agent` | `trial_listings_used` / `trial_listings_limit` (10), platform `GEMINI_API_KEY` enforcement & error UX |
| `04` | `remote-http-cli-worker-and-workspace-tokens` | `ready-for-agent` | `workspace_worker_tokens` (`els_wk_...`), `api-auth.ts` bearer support, `--api-url` + `--token` HTTP mode in `src/cli/worker.ts` |
| `05` | `workspace-settings-ui-and-trial-meter` | `ready-for-agent` | `/settings` page with Discord profile card, `X / 10` trial meter, mode toggle, and worker token generator |
| `06` | `discord-server-announcements-and-webhook-gate` | `ready-for-agent` | Env-flagged Discord server invite banner & system announcement webhook helper |
| `07` | `production-deploy-and-extension-origin` | `ready-for-human` | Node.js host deploy, Supabase Discord OAuth redirect URI, `extension/manifest.json` prod origin |

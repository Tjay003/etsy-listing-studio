# 01: Admin: server-side pagination and SQL aggregates

**Parent Spec:** [Verify-skill findings](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Estimated Effort:** Medium (one migration)

## Problem
`/admin` (Platform Admin dashboard) builds everything in Node from unbounded selects. Supabase caps every PostgREST response at `max_rows = 1000` (`supabase/config.toml:19`) and returns the first 1,000 rows with no error.

In `src/services/admin-credits-service.ts`:
- `listAdminWorkspaces` (`:79`) selects all `workspaces`, `credit_wallets`, `user_profiles` and **all `credit_ledger` rows**, plus `auth.admin.listUsers({ perPage: 1000 })`, then joins and filters in memory.
  - Past 1,000 workspaces the table silently drops workspaces (the client pager, commit f26854e, shows "of 1,000").
  - **The ledger breaks first:** past 1,000 ledger rows in total (every cloud run and grant writes one), "Cloud runs", "USD spent" and "Last activity" go wrong for every workspace whose rows fall outside the first 1,000.
  - Past 1,000 users, owner emails show as missing, and searching by those emails finds nothing.
- `getAdminSummary` (`:39`) sums all `credit_wallets` rows in Node, so "Total Credits Outstanding" undercounts past 1,000 wallets. The monthly ledger select has the same cap for "cloud runs this month" and "USD spent this month".

Reproduced locally: seeding 1,000+ workspaces makes the pager read "26–50 of 1,000 … Page 2 / 40" (evidence from the `admin-credit-grant` journey).

## What to do
1. Add a migration with two `security definer` SQL functions, callable only by `service_role` (`revoke execute ... from public, anon, authenticated`):
   - `admin_list_workspaces(p_query text, p_limit int, p_offset int)` returns one page of rows with the same fields as `AdminWorkspaceRow` plus `total_count` (via `count(*) over ()`). It joins `workspaces`, `credit_wallets`, `user_profiles` and `auth.users` (email), and aggregates `credit_ledger` per workspace with `group by` (cloud runs and USD only for `vision_copywriting` / `scene_generation`, last activity = max `created_at`). Search: `ilike` on workspace name, owner email, Discord username, and workspace id text. Order by `workspaces.created_at desc`.
   - `admin_summary(p_month_start timestamptz)` returns total credits outstanding (same formula as `totalAvailableCredits`), and this month's cloud runs and USD spent.
2. Rewrite `listAdminWorkspaces(serviceDb, { query, page, pageSize })` to return `{ rows, total }` through `rpc`. Rewrite `getAdminSummary` to call `admin_summary`. Keep `AdminWorkspaceRow` field names so the UI changes stay small.
3. `GET /api/admin/workspaces` (`src/app/api/admin/workspaces/route.ts`) accepts `q`, `page`, `pageSize` (cap 100) and returns `{ workspaces, total }`.
4. `src/app/(app)/admin/admin-dashboard-client.tsx`: replace the client-side slice (`PAGE_SIZE`, `pageWorkspaces`) with server fetches. Keep the existing pager markup (`nav[aria-label="Workspaces pagination"]`, "a–b of N", Previous / "Page X / M" / Next). Debounce the search box (about 300 ms) and reset to page 1 on a new query. "Across N workspaces" uses `total`.
5. Regenerate `src/lib/database.types.ts` (generated Supabase types are enforced, see commit 6f2b719).

## Test first
- Integration (`tests/integration/`): seed 1,005 workspaces with wallets, plus 1,005 ledger rows for one workspace. Assert:
  - `total === 1005`
  - page 41 at page size 25 returns 5 rows
  - the busy workspace's `totalCloudRuns` counts all of its cloud rows, not a capped number
  - the summary's credits outstanding equals the SQL sum
- Integration: calling the RPCs with the anon or authenticated client fails (permission denied).

## Acceptance Criteria
- No admin query depends on PostgREST returning every row.
- The pager shows the true total, for example "of 1,005".
- Search finds a workspace on page 2+ by owner email.
- The `admin-credit-grant` journey passes: `node .claude/skills/verify-etsy-studio/scripts/drive.mjs admin-credit-grant`. Update its "of 1,000" expectation and the Gotcha in `.claude/skills/verify-etsy-studio/features/admin-credit-grant.md`.

## Resolution
- Migration `20261217000001_admin_paging_rpcs.sql` adds `admin_list_workspaces` and `admin_summary`. Both check for `service_role` and are revoked from `public`, `anon` and `authenticated`.
- Differences from the plan above:
  - Search uses `strpos` on lower-cased text, not `ilike`, so `%` and `_` are plain text.
  - `admin_summary` also returns the workspace count and the bucket storage totals. "Across N workspaces" uses that count, because the table's `total` changes with the search.
  - Ties on `created_at` are broken by `id`, so pages never repeat or skip a workspace.
- Types for the two functions were added to `database.types.ts` by hand from `supabase gen types` output. The current CLI formats the whole file differently.
- Tests: `tests/integration/admin-paging.test.ts` (1,005 workspaces and 1,005 ledger rows) and the `admin-credit-grant` journey.

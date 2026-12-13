# 01: Workspace storage usage table and counter RPCs (migration)

**Parent Spec:** [Storage Quota](../spec.md) (P22; decisions 1–3)
**Blocked by:** none
**Status:** `ready-for-agent`
**Labels:** `schema`, `migration`, `storage`
**Estimated Effort:** Medium (2–3 h)

> **Schema ticket.** Run it alone: never in parallel with any other migration, including any migration from the `listing-export` effort. It is purely additive. It must reach production with `npx supabase db push` **before** any code that reads it (tickets 03, 05, 07) is deployed. Only push to production when the owner says so.

## Problem
There is nowhere to keep per-Workspace storage usage. The only usage number is a bucket-wide total. Each server instance computes it by listing every object in the bucket (`src/services/storage-service.ts:191-217`). Tickets 03, 05 and 07 need a shared, current, per-Workspace count that only `service_role` can change.

## What to do
1. Add a new migration `supabase/migrations/<next-free-ts>_workspace_storage_usage.sql`:
   - Table `public.workspace_storage_usage`:
     - `workspace_id uuid primary key references public.workspaces(id) on delete cascade`
     - `bytes_used bigint not null default 0 check (bytes_used >= 0)`
     - `object_count integer not null default 0 check (object_count >= 0)`
     - `reconciled_at timestamptz` (null until the first reconcile)
     - `updated_at timestamptz not null default now()`
   - `alter table … enable row level security;`. One policy, `workspace_storage_usage_select`: `for select to authenticated using (public.is_workspace_member(workspace_id))`. No insert/update/delete policies.
   - Function `public.try_add_workspace_storage(p_workspace_id uuid, p_bytes bigint, p_objects int, p_quota_bytes bigint, p_bucket_max_bytes bigint, p_bucket_max_objects int) returns table(allowed boolean, reason text, workspace_bytes bigint, bucket_bytes bigint, bucket_objects bigint)`:
     - `language plpgsql security definer set search_path = public`.
     - Raise if `auth.role() <> 'service_role'`. Reject `p_bytes < 0` or `p_objects < 0`.
     - `insert … on conflict do nothing` for the Workspace row, then `select … for update` on it.
     - Compute bucket totals with `sum(bytes_used), sum(object_count)` over the whole table.
     - If `workspace bytes + p_bytes > p_quota_bytes`, return `allowed=false, reason='workspace_quota'`. Else if the bucket bytes or objects would pass their maxima, return `allowed=false, reason='bucket_ceiling'`. Otherwise add `p_bytes`/`p_objects`, set `updated_at = now()`, and return `allowed=true, reason=null` with the new totals.
   - Function `public.subtract_workspace_storage(p_workspace_id uuid, p_bytes bigint, p_objects int) returns void`. Same header and role check. Upsert, then `bytes_used = greatest(0, bytes_used - p_bytes)`, same clamp for objects.
   - `revoke execute on function … from public, anon, authenticated;` and `grant execute … to service_role;` for both functions, following `20261125000001_usage_based_credits_and_admin_grants.sql:210-214`.
   - Reconcile (ticket 05) writes absolute values with a plain service_role upsert, so it needs no function.
2. Apply locally: `corepack pnpm db:migrate:local`, then `corepack pnpm db:types` to regenerate `src/lib/database.types.ts`.
3. Add `try_add_workspace_storage` and `subtract_workspace_storage` to the `it.each` list in `tests/unit/sql-security-guardrails.test.ts:38-45`. Also add them to the "revoked from authenticated" assertion (`:77`), or add a matching case for them.

## Files
- new `supabase/migrations/<ts>_workspace_storage_usage.sql`
- `src/lib/database.types.ts` (regenerated, not hand-edited)
- `tests/unit/sql-security-guardrails.test.ts`
- new `tests/integration/workspace-storage-usage.test.ts`

## Test first (red before the migration exists)
Integration, against **local** Supabase only (`tests/helpers/operators.ts`: `adminClient()`, `createOperator()`):
- service_role `try_add_workspace_storage(ws, 100, 1, quota=150, …)` → `allowed=true, workspace_bytes=100`. A second call with 100 → `allowed=false, reason='workspace_quota'`, and `bytes_used` stays 100.
- Two Workspaces near a small bucket max: the second one's add returns `reason='bucket_ceiling'`.
- `subtract_workspace_storage(ws, 500, 5)` on 100 bytes → `bytes_used = 0`, `object_count = 0`. No error.
- An authenticated Operator calling either RPC gets an error (permission denied). An Operator can `select` their own Workspace's row and gets `[]` for another Workspace's row. Insert, update and delete by an Operator change nothing.
- Deleting the Workspace removes the row (cascade).
- Unit: the guardrail test fails until both functions are listed and have the definer, search_path and revoke lines.

## Acceptance Criteria
- `corepack pnpm db:migrate:local` applies cleanly on a fresh `db reset`.
- The new integration test and `tests/unit/sql-security-guardrails.test.ts` pass. `corepack pnpm typecheck` passes with the regenerated types.
- No existing table, column or function is changed.
- Deploy note left in `## Comments`: "push with `npx supabase db push` before deploying 03/05/07".

## Comments

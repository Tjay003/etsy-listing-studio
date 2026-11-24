# 01: Usage-Based Credit Wallet Schema & Admin Grant RPC

**What to build:** Add a database migration and wallet service layer so new Workspaces provision with `0` credits by default, `credit_ledger` records `admin_adjustment` and `credit_refund` events, cloud usage settles atomically after provider calls via a clamped-to-zero RPC (`settle_usage_credits`), and a `service_role`-only RPC (`admin_adjust_credits`) lets a Platform Admin grant or deduct non-expiring credits with a required reason note.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] SQL migration updates `ensure_workspace()` default initial allowance from `500` to `0` so newly created Workspaces start at `0` credits.
- [ ] SQL migration expands `credit_ledger.action_type` check constraint to allow `admin_adjustment` and `credit_refund` while preserving ledger immutability triggers and RLS.
- [ ] SQL migration adds `settle_usage_credits(p_workspace_id, p_credits, p_action_type, p_provider, p_product_id, p_estimated_usd_cost, p_metadata)` which atomically deducts monthly credits first then top-up credits, clamps the balance at `0` if `p_credits` exceeds remaining balance, and appends an immutable `credit_ledger` row with the full `estimated_usd_cost` and metadata.
- [ ] SQL migration adds `admin_adjust_credits(p_workspace_id, p_credits_delta, p_reason, p_admin_email, p_metadata)` callable ONLY by `service_role`, rejecting empty reasons or zero deltas, adjusting `topup_credits_balance` clamped at `0`, and appending an `admin_adjustment` ledger row.
- [ ] Wallet service exposes typed helpers for `settleUsageCredits` and `adminAdjustCredits`, and local Supabase integration tests pass after `corepack pnpm db:migrate:local`.

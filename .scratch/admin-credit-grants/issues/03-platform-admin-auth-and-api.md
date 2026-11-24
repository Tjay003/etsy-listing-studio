# 03: Platform Admin Auth Guard & Admin Credits API

**What to build:** Implement server-side Platform Admin authorization (`PLATFORM_ADMIN_EMAILS` env allowlist) and `service_role`-backed `/api/admin/*` routes to view aggregate monthly API spend, search all Workspaces, issue manual Credit Grants or adjustments, and inspect per-Workspace ledger history.

**Blocked by:** 01

**Status:** resolved

- [ ] Server-side Platform Admin helper checks the authenticated user's email (case-insensitive) against `PLATFORM_ADMIN_EMAILS` and rejects unauthenticated requests with `401` and non-admin Operators with `403`.
- [ ] `GET /api/admin/summary` returns current calendar-month aggregate `estimated_usd_cost`, configured `MONTHLY_API_BUDGET_USD` (default `10`), total credits outstanding across all Workspaces, and total cloud runs this month.
- [ ] `GET /api/admin/workspaces?q=...` returns searchable Workspaces with Operator email, Discord username/avatar (when available), workspace name, combined credits remaining, total cloud runs, total estimated USD spent, and last activity timestamp.
- [ ] `POST /api/admin/workspaces/[workspaceId]/credits` validates non-zero integer `creditsDelta` and non-empty `reason`, calls `adminAdjustCredits` via `service_role`, and returns the updated balance and ledger entry.
- [ ] `GET /api/admin/workspaces/[workspaceId]/ledger` returns the Workspace's immutable ledger history (including `estimated_usd_cost`, `credits_delta`, `action_type`, `provider`, and `metadata`).
- [ ] Route tests verify `401`/`403` enforcement for non-admins, allowlist acceptance, search filtering, grant/deduct mutations with required reason, and monthly USD aggregation.

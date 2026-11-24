# 05: Platform Admin Dashboard (/admin) UI

**What to build:** Build the dedicated `/admin` dashboard accessible only to Platform Admins, featuring the monthly USD API budget tracker, searchable Workspace table, quick/custom Credit Grant modal, and per-Workspace immutable ledger drawer.

**Blocked by:** 03

**Status:** resolved

- [ ] `/admin` verifies Platform Admin status server-side and redirects or returns `403` for non-admin Operators; navigation displays an Admin link only when the signed-in user is a Platform Admin.
- [ ] Top summary bar displays current calendar-month estimated USD API spend against `MONTHLY_API_BUDGET_USD` (with progress bar), total credits outstanding, and total cloud runs this month.
- [ ] Searchable Workspace table filters by email, Discord username, or workspace name and shows current Credits Remaining, total cloud runs, estimated USD spent, and last activity.
- [ ] Per-Workspace "Grant / Adjust" modal offers quick presets (`+250`, `+500`, `+1,000`) plus custom positive/negative integer delta, requires a short reason note, submits to `POST /api/admin/workspaces/[workspaceId]/credits`, and updates the row live.
- [ ] Per-Workspace "Ledger" drawer loads and displays the immutable credit history (grants, adjustments, usage charges, provider, and admin-only estimated USD cost).

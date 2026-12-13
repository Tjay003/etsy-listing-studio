# Admin credit grant

A platform admin (an email listed in `PLATFORM_ADMIN_EMAILS`) opens the Platform Admin dashboard, finds a workspace, and grants or deducts credits with a required audit reason. The workspace's wallet and credit ledger update.

## Sub-features

- `admin-search` filters the Workspaces table by email, Discord name or workspace.
- `admin-grant` uses `Grant / Adjust` → `Grant or adjust credits` dialog (presets, delta, reason) → `Apply Adjustment`.
- `admin-ledger` (not driven) opens a workspace's `Ledger` drawer.

## How to get to it (user POV)

- Sidebar entry for platform admins only → `/admin`, heading `Platform Admin`.
- A row's `Grant / Adjust` and `Ledger` buttons.

## Driving it with drive.mjs

Preconditions:

- `launch.mjs` set `PLATFORM_ADMIN_EMAILS=verify-admin@studio.local`; the journey signs in as that user.
- The verify operator's workspace exists (the doctor's authenticated check provisions it).

- **Open.** `page.goto("/admin")`, heading `Platform Admin`.
- **Search.** `getByRole("searchbox", { name: "Search workspaces" }).fill("verify-operator@studio.local")`. The matching `row` appears.
- **Grant.** Click the row's `Grant / Adjust`. In `[aria-label="Grant or adjust credits"]`, fill the `spinbutton` with `500`, fill placeholder `e.g. Beta tester starter grant` with a reason, then click `Apply Adjustment`. The dialog closes.
- **Side effect.** `credit_wallets.topup_credits_balance` for the operator workspace grows by 500. The newest `credit_ledger` row has `credits_delta` 500, `action_type` `admin_adjustment`, and `metadata` `{ reason, admin_email, requested_delta }`.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs admin-credit-grant`.

## Gotchas

- The search box is `<input type="search">`, so its role is `searchbox`, not `textbox`.
- The Workspaces table is not paginated. With the local DB full of integration-test workspaces the page is about 70k px tall, so screenshots use `{ fullPage: false }`.
- Grants accumulate across runs. Assert on the before/after difference, never an absolute balance.
- A non-admin sees no Admin entry. Visiting `/admin` as the operator should be refused; that negative path is not driven yet.

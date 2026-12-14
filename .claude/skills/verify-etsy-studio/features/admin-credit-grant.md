# Admin credit grant

A platform admin (an email listed in `PLATFORM_ADMIN_EMAILS`) opens the Platform Admin dashboard, finds a workspace, and grants or deducts credits with a required audit reason. The workspace's wallet and credit ledger update.

## Sub-features

- `admin-pages` pages the Workspaces table 25 rows at a time (`Workspaces pagination`: `Previous`, `Page N / M`, `Next`).
- `admin-search` filters the Workspaces table by email, Discord name or workspace.
- `admin-grant` uses `Grant / Adjust` → `Grant or adjust credits` dialog (presets, delta, reason) → `Apply Adjustment`.
- `admin-ledger` (not driven) opens a workspace's `Ledger` drawer.
- `admin-storage` shows a `Storage` column (`<used> / 2 GB` plus a percentage; `text-warn-fg` at 90%+, `text-danger-fg` at 100%+) and a `Bucket Storage` summary card (GB used / 8 GB, objects / 25,000, `progressbar` `Bucket storage used`, `Last reconciled …` or `Not reconciled yet`). Data comes from `workspace_storage_usage`.

## How to get to it (user POV)

- Sidebar entry for platform admins only → `/admin`, heading `Platform Admin`.
- A row's `Grant / Adjust` and `Ledger` buttons.

## Driving it with drive.mjs

Preconditions:

- `launch.mjs` set `PLATFORM_ADMIN_EMAILS=verify-admin@studio.local`; the journey signs in as that user.
- The verify operator's workspace exists (the doctor's authenticated check provisions it).

- **Seed storage.** Before navigating, upsert the operator's `workspace_storage_usage.bytes_used` to `1.5 * 1024 ** 3`. The previous row (or its absence) is restored in a `finally`.
- **Open.** `page.goto("/admin")`, heading `Platform Admin`. `getByTestId("admin-bucket-storage")` shows `Bucket Storage` and the `progressbar` `Bucket storage used`.
- **Pages.** With more than 25 workspaces, `tbody tr` count is 25 and `navigation` `Workspaces pagination` shows `Page 1 / M`. The range text `1–25 of N` matches the real `workspaces` count. `Next` shows `Page 2 / M` with different rows.
- **Search.** `getByRole("searchbox", { name: "Search workspaces" }).fill("verify-operator@studio.local")`. The table jumps back to page 1 and shows exactly the matching `row`. Its `getByTestId("admin-storage-cell")` reads `1.5 / 2 GB` (fact `admin storage column`, shot `admin-storage`).
- **Grant.** Click the row's `Grant / Adjust`. In `[aria-label="Grant or adjust credits"]`, fill the `spinbutton` with `500`, fill placeholder `e.g. Beta tester starter grant` with a reason, then click `Apply Adjustment`. The dialog closes.
- **Side effect.** `credit_wallets.topup_credits_balance` for the operator workspace grows by 500. The newest `credit_ledger` row has `credits_delta` 500, `action_type` `admin_adjustment`, and `metadata` `{ reason, admin_email, requested_delta }`.
- **Run it.** `node .claude/skills/verify-etsy-studio/scripts/drive.mjs admin-credit-grant`.

## Gotchas

- The search box is `<input type="search">`, so its role is `searchbox`, not `textbox`.
- The local DB holds thousands of integration-test workspaces, so the pager is always visible locally. With 25 or fewer workspaces it is hidden, and the journey records that instead of failing.
- Paging, search and totals run in SQL (`admin_list_workspaces`, `admin_summary`, service_role only), so they stay right past PostgREST's 1,000-row cap. Search waits 300 ms after typing and the table has `aria-busy="true"` until the rows arrive; wait for `aria-busy="false"` before counting rows.
- Grants accumulate across runs. Assert on the before/after difference, never an absolute balance.
- A non-admin sees no Admin entry. Visiting `/admin` as the operator should be refused; that negative path is not driven yet.

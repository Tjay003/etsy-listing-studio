# Usage-Based Credit Wallet and Env-Gated Platform Admin Grants

We retire the fixed 10-listing `trial_listings_*` counter on `workspaces` and unify all server-side cloud AI metering (`direct_api` copywriting and cloud scene generation) into the existing per-Workspace `Credit Wallet` (`credit_wallets` + `credit_ledger`). New Workspaces start at `0` credits until a `Platform Admin` issues a manual `Credit Grant` (stored in non-expiring `topup_credits_balance` with a required reason in `credit_ledger`); local `cli_queue` worker runs remain `$0` and unmetered.

Cloud calls convert actual provider usage (`usageMetadata` prompt/output/thinking tokens or per-image USD unit cost, using a configurable `GEMINI_COPY_MODEL` and per-model rate table) into integer credits via `Math.ceil(usdCost * CREDITS_PER_USD)` (default `CREDITS_PER_USD=1000`, minimum `1` credit). Metering uses a pre-flight `> 0` credit gate followed by post-call exact settlement clamped to `0` (preventing negative balances and ensuring failed API calls never deduct credits), while keeping `estimated_usd_cost` private to `/admin` so Operators see only Credits and the admin can track monthly spend against `MONTHLY_API_BUDGET_USD`.

## Considered Options

- **USD-denominated wallet shown to Operators**: Rejected to avoid exposing raw provider pricing and letting Operators back-calculate margins from what they paid.
- **Flat 1 credit per listing**: Rejected because heavy multi-image/long-spec listings and cloud scenes consume significantly more API budget than lightweight tweaks.
- **Database `is_admin` role column**: Rejected in favor of a server-side `PLATFORM_ADMIN_EMAILS` env allowlist backed by `service_role` on `/admin` and `/api/admin/*`, keeping only two user-facing roles (`Operator` and `Platform Admin`) and eliminating SQL/RLS privilege-escalation risk.
- **Upfront credit deduction before provider call**: Rejected for token-metered calls because exact token usage is only known after the provider responds; post-call settlement also avoids orphaned deductions on provider failures.

## Consequences

- `Credit Wallet` enforcement is always active for `direct_api` cloud calls; `BILLING_ENABLED` only gates self-serve checkout/top-up UI (showing a "request credits / join Discord or use free Local CLI Worker" CTA when at `0` credits).
- `ensure_workspace()` default initial allowance changes from `500` to `0`.
- Operators see a single combined "Credits Remaining" balance while `credit_wallets` retains `monthly_credits_remaining` for future subscription tiers.

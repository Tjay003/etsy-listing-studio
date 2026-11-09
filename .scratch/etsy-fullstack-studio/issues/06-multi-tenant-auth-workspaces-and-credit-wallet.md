# 06: Multi-Tenant Foundation â€” Supabase Auth, Workspaces, Shop Profiles & Credit Wallet

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** End-to-end authentication (`Sign Up`, `Sign In`, `Sign Out`), automatic first-login provisioning of an isolated **Workspace**, default **Shop Profile**, and **`Credit Wallet`** (monthly credit allowance + non-expiring top-up credit balance), multi-Shop Profile switching and settings management (brand voice, banned phrases, policy footer, item numbering `#001`, Google Sheets webhook URL), and the **Credit Wallet & Usage Dashboard** where an **Operator** can view their live credit balance, inspect the itemized usage ledger, and click **"Add More Credits"** to top up their balance.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] An Operator can sign up, sign in, and sign out, and on first login is automatically provisioned an isolated `Workspace`, a default `Shop Profile`, and a `Credit Wallet` with an initial monthly credit allowance.
- [x] Row-Level Security (RLS) and service-layer tenant checks strictly isolate `Workspace`, `Shop Profile`, and `Credit Wallet` data so one Operator can never read or mutate another Workspace's records.
- [x] An Operator can create, edit, and switch between multiple `Shop Profiles` within their `Workspace` (configuring shop name, voice rules, banned language, policy footer toggle, starting item number, and Google Sheets webhook URL).
- [x] The top navigation bar displays the active `Workspace`, active `Shop Profile` switcher, and a live `Credit Wallet` pill showing total available credits (`monthly_credits_remaining + topup_credits_balance`).
- [x] The `Credit Wallet & Usage Dashboard` displays monthly allowance progress, top-up credit balance, 1-click credit top-up packages ("Add More Credits") that atomically increment `topup_credits_balance` and record a `credit_topup` ledger entry, and an immutable usage history table.
- [x] Automated integration tests at the service seam verify tenant isolation, atomic credit deduction (consuming monthly credits before top-up credits, and rejecting requests when total credits are insufficient), and credit top-ups.

## Answer

Implemented on branch `subagent-Ticket-06-Implementer-self-f2af046f`.

- Scaffold: Next.js 14 + TypeScript + Tailwind 3 (handoff tokens/fonts in `src/app/tokens.css`, `public/fonts`), pnpm 9 via corepack, vitest.
- DB: `supabase/migrations/20261110000001_core_schema.sql` has all spec tables with RLS, `ensure_workspace` (idempotent first-login provisioning), atomic `deduct_credits` (monthly first, then top-up), `topup_credits` (500/2000/10000), `next_item_number`, and an immutable ledger. Clients cannot write wallet/ledger/membership directly.
- Services (`src/services`) apply explicit workspace filters on top of RLS. Tests in `tests/` cover provisioning, tenant isolation, shop profiles, atomic/concurrent deduction, insufficient credits, top-ups and ledger immutability.
- UI: sign in/up/magic link, sign out, app shell with workspace, Shop Profile switcher (cookie), live credit pill, `/credits` wallet and ledger with top-up packs, `/shop-profiles` editor and copywriting-engine switch.
- Local DB: project_id `etsy-listing-studio`, API 55421, DB 55422, Studio 55423, mail 55424. Start with `corepack pnpm db:start`.
- Not done: Google OAuth button (needs provider keys), real payments (top-up is 1-click, prices are [PRICE] placeholders).


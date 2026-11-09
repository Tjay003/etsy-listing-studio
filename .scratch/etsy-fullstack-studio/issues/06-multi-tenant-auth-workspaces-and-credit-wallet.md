# 06: Multi-Tenant Foundation — Supabase Auth, Workspaces, Shop Profiles & Credit Wallet

**Parent Spec:** [Specification: Etsy Full-Stack Listing Studio](../spec.md)

**What to build:** End-to-end authentication (`Sign Up`, `Sign In`, `Sign Out`), automatic first-login provisioning of an isolated **Workspace**, default **Shop Profile**, and **`Credit Wallet`** (monthly credit allowance + non-expiring top-up credit balance), multi-Shop Profile switching and settings management (brand voice, banned phrases, policy footer, item numbering `#001`, Google Sheets webhook URL), and the **Credit Wallet & Usage Dashboard** where an **Operator** can view their live credit balance, inspect the itemized usage ledger, and click **"Add More Credits"** to top up their balance.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] An Operator can sign up, sign in, and sign out, and on first login is automatically provisioned an isolated `Workspace`, a default `Shop Profile`, and a `Credit Wallet` with an initial monthly credit allowance.
- [ ] Row-Level Security (RLS) and service-layer tenant checks strictly isolate `Workspace`, `Shop Profile`, and `Credit Wallet` data so one Operator can never read or mutate another Workspace's records.
- [ ] An Operator can create, edit, and switch between multiple `Shop Profiles` within their `Workspace` (configuring shop name, voice rules, banned language, policy footer toggle, starting item number, and Google Sheets webhook URL).
- [ ] The top navigation bar displays the active `Workspace`, active `Shop Profile` switcher, and a live `Credit Wallet` pill showing total available credits (`monthly_credits_remaining + topup_credits_balance`).
- [ ] The `Credit Wallet & Usage Dashboard` displays monthly allowance progress, top-up credit balance, 1-click credit top-up packages ("Add More Credits") that atomically increment `topup_credits_balance` and record a `credit_topup` ledger entry, and an immutable usage history table.
- [ ] Automated integration tests at the service seam verify tenant isolation, atomic credit deduction (consuming monthly credits before top-up credits, and rejecting requests when total credits are insufficient), and credit top-ups.

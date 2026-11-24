# 04: Operator Credit Wallet Meter & Zero-Credit Guidance UI

**What to build:** Replace the 10-listing Cloud Trial meter in Operator-facing settings and workspace UI with a unified single-number "Credits Remaining" Credit Wallet display (showing only Credits, never USD) and clear guidance when balance reaches `0`.

**Blocked by:** 02

**Status:** resolved

- [ ] `/settings` replaces the 10-listing trial progress bar with the Workspace's combined "Credits Remaining" balance (Credits only — zero USD amounts or conversion formulas exposed to Operators).
- [ ] Top navigation / Studio credit indicators show the live Credit Wallet balance whenever a Workspace uses cloud mode, without requiring `BILLING_ENABLED=true`.
- [ ] When an Operator has `0` credits in `direct_api` mode and `BILLING_ENABLED` is `false`, self-serve checkout/top-up buttons remain hidden and a clear callout guides them to request a Credit Grant (via Discord/admin link if configured) or switch to the free Local CLI Worker.
- [ ] Insufficient-credit (`402`) responses from cloud copywriting or scene generation render a clear, actionable zero-credit state in Studio instead of a generic error.

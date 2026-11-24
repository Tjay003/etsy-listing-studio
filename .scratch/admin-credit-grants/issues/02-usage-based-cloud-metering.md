# 02: Usage-Based Cloud Metering for Copywriting & Scene Generation

**What to build:** Replace the 10-listing trial counter with always-on usage-based Credit Wallet metering for all server-side `direct_api` cloud copywriting and cloud scene generation calls, while keeping local `cli_queue` worker runs completely free and unmetered.

**Blocked by:** 01

**Status:** resolved

- [ ] Cloud Gemini copywriting model is configurable via `GEMINI_COPY_MODEL` (Flash-tier default) with a per-model token rate table (input tokens + output/thinking tokens) and per-image scene cost table, converting USD cost to integer credits via `Math.ceil(usdCost * CREDITS_PER_USD)` (default `1000`, minimum `1` credit).
- [ ] Gemini (`usageMetadata` including `promptTokenCount`, `candidatesTokenCount`, `thoughtsTokenCount`) and OpenAI (`usage`) responses are parsed to compute exact `estimated_usd_cost` and `credits_used`.
- [ ] Cloud copywriting (`direct_api`) and cloud scene generation enforce a pre-flight `> 0` credit balance check returning `402 Insufficient Credits` when balance is `0`, unconditionally regardless of `BILLING_ENABLED`.
- [ ] After a successful cloud provider call, exact usage-based credits are settled via `settleUsageCredits` (clamping to `0` on final credits); if the provider call throws an error, `0` credits are deducted.
- [ ] `cli_queue` local worker runs bypass credit checks and remain `$0` / unlimited; `consumeWorkspaceTrialQuota` / 10-listing trial checks are retired from cloud copywriting routes/services.
- [ ] Unit and integration tests cover token-to-credit math, `402` at `0` credits, proportional usage deduction, zero deduction on provider failure, last-credit clamping, and `cli_queue` `$0` bypass.

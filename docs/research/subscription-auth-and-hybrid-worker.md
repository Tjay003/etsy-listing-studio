# Subscription Auth vs. Hybrid Cloud + Local Worker Architecture

**Date:** 2026-11-22  
**Status:** Settled Architecture Reference  
**Context:** Research into whether Etsy Listing Studio can let end-users log into the hosted web app using their consumer **Claude (Pro/Max)** or **Google Antigravity / Gemini** subscriptions instead of running `agy` / `claude` locally.

---

## 1. Why Hosted Third-Party Web Apps Cannot Proxy Consumer Subscriptions

### Anthropic (Claude Pro / Max)
- **OAuth Restriction:** The official `claude` CLI authenticates via an OAuth 2.0 PKCE flow using an internal public Client ID (`9d1c250a-e61b-44d9-88ed-5944d1962f5e`) or `claude setup-token` (`sk-ant-oat01-...` stored in `~/.claude/.credentials.json` / `CLAUDE_CODE_OAUTH_TOKEN`).
- **Policy & Enforcement:** Anthropic's Consumer Terms of Service restrict consumer OAuth tokens exclusively to official first-party clients (`claude.ai` and the official `claude` CLI). Routing `sk-ant-oat01-...` tokens through a third-party SaaS backend or datacenter IP triggers server-side rejection (`credential is unauthorized for external use`) and risks automated account suspension.
- **Primary Sources:**
  - Anthropic Consumer Terms of Service & Claude Code Compliance (`claude.com`)
  - Claude Agent SDK Authentication Hierarchy (`ANTHROPIC_API_KEY` vs local `~/.claude/.credentials.json`)

### Google (Antigravity / Gemini CLI / Google AI Pro)
- **OAuth Restriction:** Google Antigravity and `@google/gemini-cli` authenticate to Google's internal Cloud Code / Code Assist backend via first-party OAuth credentials.
- **Policy & Enforcement:** Google's **Antigravity Additional Terms of Service (Section 6)** explicitly forbid routing Antigravity or Gemini CLI product-level OAuth sessions through third-party software, proxies, or external harnesses. Automated enforcement disables access with **`403 PERMISSION_DENIED`** (and enforces a strict **one-time appeal policy**).
- **Google OAuth `generative-language` Scope:** While Google offers an official `https://www.googleapis.com/auth/generative-language` OAuth 2.0 scope, it attributes quota and billing to a **Google Cloud Platform project** (`x-goog-user-project`) — **not** the user's consumer Google AI Pro / Antigravity subscription — and requires Google OAuth App Security Verification.

---

## 2. Subscription Tier vs. Developer API Credit Matrix

| Plan | Official API Key Available? | Funded by Subscription? | Notes for Etsy Listing Studio |
| :--- | :--- | :--- | :--- |
| **Google AI Studio Free Tier** | Yes (`GEMINI_API_KEY`) | Yes ($0) | Rate-limited free tier for any Google account |
| **Google AI Pro ($20/mo) / Ultra** | Yes (`GEMINI_API_KEY`) | **$10/mo** Google Cloud / AI Studio credits | Used by platform `GEMINI_API_KEY` to fund the **10-listing free cloud trial** per user |
| **Claude Pro ($20/mo)** | Separate Console API key | **No ($0 API credits)** | Consumer subscription only covers `claude.ai` and local official `claude` CLI |
| **Claude Max ($100–$200/mo)** | Yes (`ANTHROPIC_API_KEY`) | **$100–$200/mo** Console API credits | Requires linking a Claude Console org; separate from local `claude` CLI quota |
| **Local `agy -p` / `claude -p`** | No API key needed | **Yes (100% subscription)** | Allowed **only** when the unmodified official CLI binary runs on the user's own machine |

---

## 3. Compliant Hybrid Solution: Cloud Trial (`direct_api`) + Remote Local HTTP Worker (`cli_queue`)

Instead of harvesting consumer OAuth tokens or exposing `SUPABASE_SERVICE_ROLE_KEY`, Etsy Listing Studio separates execution into two compliant modes:

```text
+-------------------------------------------------------------------+
| Hosted Web App (Next.js on Node Host + Supabase + Cloudflare R2)  |
|                                                                   |
|  Mode A: Cloud Trial (<= 10 listings/workspace)                   |
|    -> Executes in-process via platform GEMINI_API_KEY             |
|       (funded by owner's Google AI Pro $10/mo credits)            |
|                                                                   |
|  Mode B: Local Subscription Worker (unlimited, $0 platform cost)  |
|    -> Queues job in Postgres (`status = 'queued'`)                |
|    -> User runs local worker with scoped `els_wk_...` token       |
+---------------------------------+---------------------------------+
                                  | HTTPS (Bearer els_wk_...)
                                  v
+-------------------------------------------------------------------+
| User's Own Computer                                               |
|  1. Polls `/api/workspaces/:id/jobs` to claim next queued job     |
|  2. Downloads 48-tile Sharp contact sheet + prompt                |
|  3. Spawns unmodified official `agy -p` or `claude -p` locally    |
|  4. Streams `>_ Live CLI` progress + validated JSON back to API   |
+-------------------------------------------------------------------+
```

### Why This Works
1. **Zero-Friction Onboarding:** Every new user gets **10 free cloud listings** immediately after Discord sign-in — no terminal, no API keys, no local setup.
2. **Unlimited Subscription Usage:** Users who already pay for **Claude Pro/Max** or **Antigravity** switch to `cli_queue` in `/settings`, copy their 1-line worker command with a scoped `els_wk_...` token, and run the official CLI on their own machine against the cloud queue.
3. **Strict Multi-Tenant Security:** End-users never receive `SUPABASE_SERVICE_ROLE_KEY`. The `els_wk_...` token is SHA-256 hashed in `workspace_worker_tokens` and scoped strictly to one `workspace_id`.

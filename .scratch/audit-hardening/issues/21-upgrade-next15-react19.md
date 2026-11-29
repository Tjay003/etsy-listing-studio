# 21: Upgrade to Next.js 15 and React 19

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 20, and every ticket that edits API routes (01–11, 15–17) so they don't conflict
**Status:** `ready-for-agent`
**Audit ref:** C1
**Estimated Effort:** High (1–2 days)

## Problem
`next@14.2.35` is flagged by `pnpm audit --prod` with 3 critical advisories (unauthenticated remote code execution: GHSA-p293-qw3h-jr36, GHSA-2xp9-vwfh-vxw4, GHSA-2464-fhr4-w9xw), 11 high (SSRF in rewrites and Server Actions, middleware bypass, several DoS) and a vulnerable bundled PostCSS — 30 advisories in total. Patched versions start at 15.5.29. Production runs this build. Next 14 is out of support.

## What to do
1. Branch `zej/audit-hardening/t21` after the other tickets merge. Run the official codemod: `npx @next/codemod@latest upgrade` targeting the latest 15.5.x (≥ 15.5.29), React 19, `eslint-config-next` to match, ESLint 9 with flat config.
2. Fix the breaking changes the codemod flags. Known ones in this repo:
   - Route handler and page `params` are now Promises (`{ params }: { params: Promise<{ workspaceId: string }> }`) — every `src/app/api/**/route.ts` and dynamic page.
   - `cookies()` / `headers()` are async: `src/lib/api-auth.ts`, `src/lib/supabase/server.ts`, `src/app/api/extension/session/route.ts`, layouts that read `ACTIVE_SHOP_COOKIE`.
   - `fetch` is no longer cached by default (check any code that relied on caching).
   - `experimental.outputFileTracingIncludes` moved to top-level `outputFileTracingIncludes` in `next.config.mjs`.
   - `@types/react` 19: `useRef` requires an argument; `JSX` namespace changes.
3. Bump `@supabase/ssr` if needed for the async cookies API.
4. Make the `pnpm audit --prod --audit-level high` CI step from ticket 20 blocking.
5. Smoke test locally: sign in, Catalog, Studio (copy + scenes), Harvest upload, Cleaner, Sheets export, `/admin`, extension session sync.

## Acceptance Criteria
- `pnpm audit --prod` reports 0 critical and 0 high.
- lint, typecheck, unit, integration and build all pass in CI.
- The smoke-test flows above work on a Vercel preview deployment before promoting to production.

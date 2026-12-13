# 03: Return to the requested page after sign-in

**Parent Spec:** [Improvement Proposals](../proposals.md) (P16)
**Blocked by:** none
**Status:** `ready-for-agent`
**Estimated Effort:** Low

## Problem
When a signed-out user opens a page such as `/studio/<id>`, `src/middleware.ts:31-32` sends them to `/sign-in` and clears the query. After login, `getPostSignInPath` (`src/services/user-profile-service.ts:112`) always lands on `/catalog` (or `/credits` when billing is on). Links to a product, shared in Discord or printed by the worker, stop working once the session expires.

## What to do
1. Middleware: when redirecting to `/sign-in`, set `?next=<original path + query>`.
2. Add a pure helper `safeNextPath(value: string | null): string | null` (for example in `src/lib/safe-next-path.ts`). It returns the value only when it:
   - starts with a single `/`, and not `//` or `/\`
   - contains no scheme and no control characters
   - does not point to `/sign-in` or `/auth/*`
   Otherwise it returns `null`.
3. Sign-in page: read `next`, pass it through as `emailRedirectTo` / OAuth `redirectTo`: `${origin}/auth/callback?next=<encoded>` (`src/app/sign-in/sign-in-client.tsx:51`, `:87`). The password path (`:69`) uses it directly.
4. `src/app/auth/callback/route.ts`: redirect to `origin + safeNextPath(next)` when valid, else `getPostSignInPath(origin)`.
5. Check the local Supabase `additional_redirect_urls` in `supabase/config.toml` still accepts the callback URL with a query string. Production redirect allow-list: note in Comments whether it needs a wildcard.

## Files
- `src/middleware.ts`
- `src/app/sign-in/page.tsx`, `src/app/sign-in/sign-in-client.tsx`
- `src/app/auth/callback/route.ts`
- new `src/lib/safe-next-path.ts`

## Test first
- Unit `tests/unit/safe-next-path.test.ts`: allows `/studio/abc?tab=copy`; blocks `https://evil.com`, `//evil.com`, `/\evil.com`, `javascript:alert(1)`, `/sign-in`, empty, null.
- Unit for the callback route: valid `next` redirects there; an invalid one falls back to `/catalog`.

## Acceptance Criteria
- Signed out, open `/studio/<id>`, sign in, land on `/studio/<id>`.
- `?next=https://evil.com` lands on `/catalog` (no open redirect).

# 03: Return to the requested page after sign-in

**Parent Spec:** [Improvement Proposals](../proposals.md) (P16)
**Blocked by:** none
**Status:** `resolved`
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

## Comments
- New `src/lib/safe-next-path.ts`: `safeNextPath(value)` returns a normalized `path?query#hash` only for a same-origin path. It rejects anything not starting with a single `/` (`//host`, absolute URLs, `javascript:`), any backslash anywhere, any control character (browsers drop tabs/newlines, so `/\t/evil.com` would become `//evil.com`), and `/sign-in` or `/auth/*` after URL normalization (so `/studio/../sign-in` is blocked too).
- `src/middleware.ts`: the signed-out redirect now sets `/sign-in?next=<path + query>` (no `next` for `/`).
- `src/app/sign-in/page.tsx`: validates `next` with `safeNextPath`; the password path lands there directly (`postSignInPath`), otherwise the default (`/catalog` or `/credits`).
- `src/app/sign-in/sign-in-client.tsx`: magic link `emailRedirectTo` and Discord `redirectTo` use `${origin}/auth/callback?next=<encoded>` when a valid `next` exists.
- `src/app/auth/callback/route.ts`: redirects to `origin + safeNextPath(next)` when valid, else `getPostSignInPath(origin)`. The `next` value is validated again here because the callback URL can be hand-crafted.
- Tests (red first, then green): `tests/unit/safe-next-path.test.ts` (5 allowed, 16 blocked incl. `https://evil.com`, `//evil.com`, `/\evil.com`, `javascript:alert(1)`, tab/newline tricks, `/sign-in`, `/auth/*`, empty, null), `tests/unit/auth-callback-route.test.ts` (valid next, no next, 4 unsafe values fall back to `/catalog`, failed exchange still goes to `/sign-in?error=callback`), `tests/unit/middleware-next.test.ts` (path + query kept in `next`; none for `/`). `pnpm typecheck` and lint clean (only pre-existing warnings).
- Redirect allow-list: Supabase Auth accepts any redirect URL whose hostname matches `site_url`, so locally (`site_url = "http://127.0.0.1:3000"`) the callback with a query string is accepted with no change to `supabase/config.toml`. Production: if the dashboard Site URL is the Vercel domain, nothing to do. If the dashboard relies on an exact entry in the Redirect URLs list instead, add a wildcard such as `https://etsy-listing-studio-eight.vercel.app/auth/callback**`; otherwise Supabase falls back to the Site URL and the user lands on the default page (safe, just no return). Not checked in the dashboard from this lane.
- Not verified in a browser (no dev server in this lane): the full signed-out `/studio/<id>` → sign in → back to `/studio/<id>` flow.

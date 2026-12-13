# 09: Signed, short-lived storage links for the Apps Script

**Parent Spec:** [Listing Export](../spec.md) (decision C2)
**Blocked by:** none (touches only the storage route and a new lib; can run in parallel with 01 and 05)
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `security`, `storage`
**Estimated Effort:** Medium (1.5–2 h)

## Problem
The Drive flow (ticket 10) needs Google's servers to download Scene Variant photos. Every photo is served only through `/api/storage/[...key]`, which requires the Operator's session and workspace membership (`src/app/api/storage/[...key]/route.ts:52-68`). The R2 bucket is private (`.env.example:19-21`; `R2_PUBLIC_BASE_URL` must stay unset). **The app has no signed URLs today** (no presigner and no HMAC helper in `src/`). An Apps Script cannot send the Operator's cookie, so it needs a link that proves the app allowed this one key for a short time.

## What to do
1. New `src/lib/storage-links.ts` (server-only, `node:crypto`, no new dependency):
   - `signStorageKey(key, { ttlSeconds = 1800, now = Date.now(), secret })` returns `{ exp, sig }`, where `sig` is the HMAC-SHA256 hex of `` `${key}\n${exp}` ``.
   - `verifyStorageSignature(key, exp, sig, { now, secret })` returns false for a missing secret, a bad hex value, an expired `exp`, or an `exp` more than 24 h ahead. It compares with `timingSafeEqual`.
   - `buildSignedStorageUrl(origin, key, opts)` returns `` `${origin}/api/storage/${encoded key segments}?exp=…&sig=…` `` or `null` when signing is off.
   - The secret comes from `process.env.STORAGE_LINK_SECRET`. Fewer than 32 characters means signing is off: sign returns `null` and verify returns false.
2. **Storage route** (`route.ts:31-120`):
   - When the query has both `exp` and `sig`: run the existing segment checks (`:43-51`), require `workspaces/<id>/…` (`:60-63`), then `verifyStorageSignature`. Valid → serve without a session. Invalid or expired → the same 404 as for a non-member, so the route never reveals whether a key exists.
   - Signed responses use `Cache-Control: private, no-store` and keep the existing `nosniff` and inline-type rules.
   - Without `exp`/`sig`, nothing changes.
3. Add `STORAGE_LINK_SECRET=` to `.env.example` with a comment: server only; generate with `openssl rand -hex 32`; leave it empty to turn Drive photos off.
4. **Owner action**, listed in `## Comments` when done: set `STORAGE_LINK_SECRET` in Vercel production (and preview) before ticket 10 ships. Never commit it.

## Files
- new `src/lib/storage-links.ts`
- `src/app/api/storage/[...key]/route.ts`
- `.env.example`
- new `tests/unit/storage-links.test.ts`
- `tests/unit/storage-route.test.ts`

## Tests (write first)
- **Unit** `tests/unit/storage-links.test.ts`, red first:
  - Sign, then verify → true.
  - A different key, a changed `exp`, an expired link, `exp` more than 24 h ahead, a short or missing secret, or a non-hex `sig` → false.
  - The URL builder encodes key segments and returns `null` when signing is off.
- **Route** `tests/unit/storage-route.test.ts`, following its existing pattern:
  - A signed request with no cookie → 200 and `Cache-Control: private, no-store`.
  - A tampered `sig` → 404.
  - Expired → 404.
  - A signed key outside `workspaces/` → 404, or 400 for `..` segments.
  - An unsigned request with no session → unchanged (401/404 as today).

## Acceptance criteria
- A link from `buildSignedStorageUrl` opens the image in a private browser window (no session) until it expires, then returns 404.
- With `STORAGE_LINK_SECRET` unset, no link is produced and the route behaves exactly as before.

## Verification
Local only: unit tests with a test secret set inside the test. Never read `.env.local`. Local disk storage (`.scratch/local-storage/`) is enough for the route test. Run `corepack pnpm check`.

## Comments
- **Built** on `feat/le09-signed-storage-links`: `src/lib/storage-links.ts`, signed branch in the storage route, `STORAGE_LINK_SECRET` in `.env.example`, tests in `tests/unit/storage-links.test.ts` and `tests/unit/storage-route.test.ts`.
- **Owner action:** before ticket 10 ships, set `STORAGE_LINK_SECRET` (generate with `openssl rand -hex 32`) in Vercel **production and preview**. Never commit it. Until it is set, signing is off and the route behaves as before.

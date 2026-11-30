# 09: Guard server-side supplier image fetches

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Audit ref:** H5
**Estimated Effort:** Low

## Problem
`fetchImageBuffer` (`src/lib/image-fetch.ts`) fetches `product_images.remote_url` with no host check, no timeout, no size cap, and follows redirects. Members can write any `remote_url` (RLS allows direct inserts via the anon key), so the server can be pointed at internal hosts or a multi-GB file during contact-sheet, scene and export builds. A slow host also holds the function until the platform timeout.

Related: `r2_key` on `product_images` is also member-writable, so a member can point a row at another workspace's object key and have the server read it.

## What to do
1. Allowlist hosts for `remote_cdn`: `*.alicdn.com`, `*.aliexpress-media.com`, `*.aliexpress.com`, `*.aliexpress.us` (same list as the extension manifest). Others → `UnsupportedImageSourceError`.
2. `https:` only, `redirect: "manual"`; follow at most 2 redirects and re-check the host each time.
3. `signal: AbortSignal.timeout(15_000)`.
4. Stream the body and abort past 15 MB (check `Content-Length` first).
5. Require `content-type` to start with `image/`.
6. For `storage_kind = 'r2'`, require the key to start with `workspaces/<workspaceId>/` of the row being processed (pass `workspaceId` into `fetchImageBuffer`).
7. Validate URLs at ingest (`ingest-service.ts`) with the same allowlist so bad rows never get created through the app.

## Files
- `src/lib/image-fetch.ts` and its callers (`evidence-sheet.ts`, `scene-generation-service.ts`, `scene-prompt-service.ts`, `listing-pack-export-service.ts`, `copywriting-service.ts`)
- `src/services/ingest-service.ts`
- `tests/unit/image-fetch.test.ts`

## Test first
- Unit: `http://169.254.169.254/` → rejected; allowlisted host redirecting to `localhost` → rejected; 20 MB body → aborted; foreign `r2_key` → rejected.

## Acceptance Criteria
- The server only fetches images from supplier CDNs or the workspace's own storage prefix, within 15 s and 15 MB.

## Comments
- 2026-11-30: `fetchImageBuffer` now allowlists `remote_cdn` hosts (exported `isAllowedImageUrl`, `https:` only, no userinfo, subdomains of `alicdn.com`, `aliexpress-media.com`, `aliexpress.com`, `aliexpress.us`). It uses `redirect: "manual"` and follows at most 2 redirects, re-checking the host on each. It has a 15 s `AbortSignal.timeout` covering every hop and the body, rejects a `Content-Length` over 15 MB, aborts a streamed body over 15 MB, and requires an `image/*` content type. New `UnsupportedImageSourceError` in `src/services/errors.ts` extends `ValidationError`, so `toHttpError` maps it to 422.
- `ImageFetchSource.workspaceId` is a required (nullable) field, so every caller has to pass it: `r2` keys must start with `workspaces/<workspaceId>/`, and a missing id refuses all `r2` reads. Callers pass the job, row or route workspace: `copywriting-service`, `evidence-sheet` (`options.workspaceId`), `scene-generation-service`, `scene-prompt-service` (new `workspaceId` option on `buildPromptPackZip`, field on `BatchFlowAgentZipEntry`; `buildCleanScenesZip` uses its param), and `listing-pack-export-service` (new `workspaceId` on `CreateListingPackOptions`). The 4 export routes pass `authCtx.workspaceId`.
- `ingestAliExpressProduct` rejects the whole ingest (422) if any main, variation or description URL fails the allowlist, before touching the DB. Extra test: `tests/unit/ingest-image-allowlist.test.ts`.
- Side effect: listing-pack exports no longer fetch a scene's `public_url` when it is a `/api/storage/...` or `R2_PUBLIC_BASE_URL` link. Those variants always have an `r2_key`, which is fetched first, so this is not a regression in practice.

## Review fixes (tickets 07–20)

- Ingest no longer rejects a whole product over one bad image. `http:` and `//` supplier URLs are upgraded to https (`normalizeSupplierImageUrl`). Main, variation and description images still outside the allowlist are dropped one by one. The ingest is refused only when main images were sent and none of them survive.
- The extension's `cleanDescImageUrl` also upgrades `http:` to `https:`.

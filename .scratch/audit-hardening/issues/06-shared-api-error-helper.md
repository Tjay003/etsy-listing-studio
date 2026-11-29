# 06: Shared API error helper and Gemini key header

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `resolved`
**Audit ref:** M8, M9
**Estimated Effort:** Medium (mechanical, ~35 routes)

## Problem
- About 35 routes copy the same block that maps errors to status codes by substring: any message containing "token" becomes 401, "not found" becomes 404. A provider error like "max tokens exceeded" is reported as an auth failure. Raw database error text is returned to the browser.
- Both Gemini calls (`copywriting-service.ts`, `scene-prompt-service.ts`) put the API key in the URL (`?key=`), which lands in proxy and error logs.

## What to do
1. Add `UnauthorizedError` (401), `ForbiddenError` (403) and `ValidationError` (422) to `src/services/errors.ts`; throw the auth ones from `src/lib/api-auth.ts` instead of plain `Error`s.
2. Add `src/lib/http-errors.ts` with `toHttpError(err): NextResponse` mapping `NotFoundError`→404, `InsufficientCreditsError` / `TrialQuotaExceededError`→402 (keep the current body shape with `code` and `settingsUrl`), `ValidationError`→422, auth errors→401/403, anything else → 500 with `"Internal server error"` (log the real error with `console.error`).
3. Replace the copied catch blocks in every `src/app/api/**/route.ts`.
4. Send the Gemini key in the `x-goog-api-key` header.

## Test first
- Unit: `toHttpError(new Error("max tokens exceeded"))` → 500, not 401.

## Acceptance Criteria
- `grep -r 'msg.includes("token")' src/app` returns nothing.
- No route returns raw Supabase/Postgres error text on a 500.
- No API key appears in any request URL.

## Comments
- Added `UnauthorizedError`/`ForbiddenError`/`ValidationError` (`src/services/errors.ts`) and `toHttpError` (`src/lib/http-errors.ts`, test `tests/unit/http-errors.test.ts`). Matches by `instanceof` or by the literal `name`, so it survives bundle splits. Also maps `AdminAuthError` to its own status.
- Every route catch that had the copied block (34 routes, plus `scrubber` and the draft-insert 500 in `drafts/route.ts`) now calls `toHttpError`. The local `errorStatus`/`errorResponse` helpers are gone. `storage/[...key]` keeps its own 400/404 handling.
- Plain `Error`s that routes used to match by substring are now typed: auth in `api-auth.ts` and `worker-token-service.ts`; not-found in worker tokens and Sheets sync; validation (422) in ingest, scene batch upload, scene generation and Sheets sync (including user webhook failures). Inline "Unauthorized workspace access" throws in the jobs routes now throw `ForbiddenError`.
- Deviations: `export/sheets` errors used to come back as 400 with `ok:false`. They now use the shared shape (422/404/500). `copywriting-service.ts` "Parent draft for tweak not found." is still a plain Error (now a 500), because ticket 01/02 owns that file. Only the Gemini header was changed there.
- Gemini key now goes in `x-goog-api-key` in `copywriting-service.ts` and `scene-prompt-service.ts`.
- Already failing before this change: `tests/integration/api-routes.test.ts`, 2 tests (revalidatePath invariant in the test env). They fail the same way on the base commit.

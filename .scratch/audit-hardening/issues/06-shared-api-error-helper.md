# 06: Shared API error helper and Gemini key header

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** none
**Status:** `ready-for-agent`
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

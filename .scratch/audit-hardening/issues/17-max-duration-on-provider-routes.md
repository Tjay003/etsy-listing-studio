# 17: Add max durations to provider routes

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 01
**Status:** `resolved`
**Audit ref:** M4
**Estimated Effort:** Low

## Problem
No route sets `export const maxDuration`. Routes that call AI providers synchronously can run 30–90 s (GPT Image renders, vision copy with a 48-tile contact sheet). If the platform timeout cuts the request after the provider has billed the platform key but before settlement and save, the cost is lost and the job is left hanging (tickets 01/02 handle the job side).

## What to do
1. Add `export const maxDuration = 300` (or the plan's maximum) and `export const runtime = "nodejs"` to:
   - `jobs/route.ts` (Cloud copy)
   - `products/[productId]/scenes/route.ts`
   - `products/[productId]/scene-prompts/route.ts`
   - `export/batch-pack/route.ts`, `products/[productId]/export/pack/route.ts`, `scene-prompts/batch-download/route.ts` (ZIP builds)
2. Give each provider `fetch` an `AbortSignal.timeout` shorter than `maxDuration` (e.g. 240 s) so the code fails the job itself instead of being killed.
3. Confirm the Vercel plan's limit and record it in `MEMORY.md`.

## Acceptance Criteria
- Every provider call ends in either a saved result or a `failed` job, never a platform-killed request.

## Comments
- The six routes export `runtime = "nodejs"` and `maxDuration = 300`.
- `src/lib/provider-timeout.ts`: one 240 s `AbortSignal.timeout` per provider phase (env `PROVIDER_TIMEOUT_MS` overrides it). It is shared across the Gemini->OpenAI Cloud copy fallback and across the per-image loop in both image adapters, so the phase as a whole stays under 300 s. In the image loops, a timeout after at least one finished render keeps the finished renders (they get settled through ticket 16's partial-save path). Cloud scene planning passes the same deadline.
- Deviation: the Vercel plan isn't confirmed. The project is under the `jemuzus-projects` team scope and the Vercel MCP needs team authorization. MEMORY.md records that 300 s is the Hobby/Fluid maximum, so it is safe on every plan.
- The deadline covers only the provider phase. Evidence-sheet image fetches before it have their own 15 s per-image timeout, so a very slow fetch phase plus a 240 s provider call could still come close to 300 s.
- Test: `tests/unit/provider-timeouts.test.ts`.
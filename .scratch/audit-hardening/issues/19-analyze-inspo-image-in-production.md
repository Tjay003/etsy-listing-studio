# 19: Make Analyze Inspo Image work in production

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 05
**Status:** `resolved`
**Audit ref:** M5
**Estimated Effort:** Low–Medium

## Problem
`POST .../shop-profiles/[shopId]/analyze-theme` writes uploads to `process.cwd()/.scratch/theme-inspo` and spawns the `agy` / `claude` CLI from inside the web server. On Vercel the filesystem is read-only and neither CLI exists, so it always returns 500. Locally on Windows, the multi-line instruction is passed through `cmd.exe` as an argument, which very likely truncates it at the first newline.

## Decision needed (triage)
- **A. Cloud call (recommended):** analyse the images with the same Gemini vision call Cloud copy uses, metered as `vision_copywriting` (small cost per run).
- **B. Queue it:** enqueue a `theme.analyze` job for the local worker like copy and scene prompts, and show the result when the worker completes it.
- Either way, the web server never spawns a CLI.

## What to do (option A)
1. Replace the CLI loop with a Gemini/OpenAI vision request (images inline, the same instruction, JSON response `{ "theme": string }`).
2. Reserve and settle credits (ticket 05); 402 when empty.
3. No temp files; work on buffers.
4. Remove the `defaultExecutor` / `buildProviderInvocation` imports from the route.

## Acceptance Criteria
- Analyze Inspo Image returns a theme on the Vercel deployment.
- No API route spawns a child process (`grep -r "spawn\|defaultExecutor" src/app` is empty).

## Comments
- Triage: option A chosen by orchestrator.
- The route now reads the uploads into buffers and calls `analyzeInspoTheme` in the new `src/services/theme-analysis-service.ts`. It makes one Cloud vision call (OpenAI if `OPENAI_API_KEY` is set, otherwise Gemini with the key in the `x-goog-api-key` header), with the images inline and a JSON `{ "theme" }` response.
- Credits: `reserveCloudTextCallCredits` (`vision_copywriting`) runs before the call, `settleReservation` charges the token cost after it (ledger metadata `kind: "theme_analysis"`), and the hold is released at 0 on failure. An empty wallet returns 402 through `toHttpError`. The response also includes `creditsDeducted`.
- No temp files, no CLI imports. The provider fetch has a 120 s `AbortSignal.timeout`. I did not add `maxDuration` because ticket 17's list doesn't include this route.
- Guard test: `tests/unit/theme-analysis-service.test.ts` fails if any file under `src/app` mentions `spawn`, `defaultExecutor`, `child_process` or imports `@/cli/`.

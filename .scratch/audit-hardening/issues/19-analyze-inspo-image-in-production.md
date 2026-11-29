# 19: Make Analyze Inspo Image work in production

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 05
**Status:** `needs-triage`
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

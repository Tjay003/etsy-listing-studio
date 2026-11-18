# 04: Automated Local CLI Copywriter Worker (`claude` / `agy`) & Deploy API Readiness

**Parent Spec:** [Local Testing & Launch Readiness Spec](./spec.md)
**Status:** `resolved`
**Model Hint:** `inherit`

## What to build
1. **Automated CLI Worker Runner (`src/cli/worker.ts` + `"jobs:worker"` script in `package.json`)**:
   - Polls `claimNextJob()` (or `--once` for single-pass runs, `--provider=auto|claude|agy`, `--workspace=<id>`).
   - Builds the 48-tile Sharp contact sheet via `prepareEvidenceSheet()` into `.scratch/evidence/<jobId>/contact-sheet.jpg` and writes a self-contained prompt file using `COPYWRITING_SYSTEM_PROMPT` + `buildCopywritingPrompt()`.
   - Invokes local `claude` (`claude -p ... --output-format json`) or `agy` (`agy -p ... --output-format json`) non-interactively, instructing it to inspect `contact-sheet.jpg` and return strict `CopywritingResultDraftV1` JSON.
   - Parses JSON, validates with `validateCopywritingDraft()` (retrying once with validation feedback if blocking errors occur), and calls `completeJob()` or `failJob()` while updating job progress stages (`evidence` -> `synthesis` -> `validation` -> `completed`).
2. **Production `direct_api` Readiness (`src/services/copywriting-service.ts`)**:
   - Keep Gemini (`GEMINI_API_KEY` / `GOOGLE_API_KEY`) support and add OpenAI (`OPENAI_API_KEY`, `gpt-4.1-mini` / `gpt-4o-mini` vision) fallback when `GEMINI_API_KEY` is absent.
   - When `NODE_ENV === "production"` (or `ALLOW_MOCK_COPY !== "true"` in `direct_api` mode) and no cloud LLM API key is configured, fail clearly instead of silently saving deterministic mock copy.
3. **Studio & Settings UX Polish**:
   - Update `CopywriterPane` and `ShopProfilesPage` to display clear instructions for running `pnpm jobs:worker` when `copywriting_mode === "cli_queue"`, and disable/warn on `direct_api` if no cloud API key is configured yet.

## Acceptance Criteria
- [ ] Running `pnpm jobs:worker -- --once` claims a queued copywriting job, invokes `claude` or `agy` with the generated `contact-sheet.jpg`, validates the output against Etsy rules, and completes the draft in Supabase at `$0` API cost.
- [ ] `CopywriterPane` polls and displays the newly created draft automatically once the worker finishes.
- [ ] `direct_api` supports both Gemini and OpenAI vision APIs when keys are present and fails explicitly without keys in production.
- [ ] Unit tests verify CLI output parsing, validation retry logic, and provider selection without invoking live paid APIs.

## Answer
Added src/cli/worker.ts (pnpm jobs:worker; --once, --provider=auto|agy|claude, --workspace). auto tries agy then claude; output is parsed, validated with one retry, then completeJob/failJob. direct_api now supports Gemini then OpenAI and fails fast without a key unless ALLOW_MOCK_COPY=true (or test). UI text updated. Tests: tests/cli-worker.test.ts (10 pass, fake executor).


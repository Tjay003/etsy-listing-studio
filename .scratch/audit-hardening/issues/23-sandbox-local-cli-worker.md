# 23: Sandbox the local CLI worker

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 22
**Status:** `ready-for-agent` (once 22 is resolved)
**Audit ref:** C2, M6
**Estimated Effort:** Medium

## Goal
Whatever text the AI reads (supplier titles, descriptions, banned-phrase lists, model output fed back on retry), the worst it can do is produce a bad draft that the server rejects. It can never run commands, touch files outside its job folder, or keep running after a timeout.

## Problem
- `agy` runs with `--dangerously-skip-permissions` on prompts containing untrusted supplier text (`src/cli/worker.ts:100`, `src/lib/standalone-worker-script.ts:83`).
- On Windows the worker spawns with `shell: true` and quotes args with `shellQuote` (`worker.ts:328`), which escapes `"` as `\"`. `cmd.exe` ignores backslash escapes, so a `"` in retry text (validation messages quote model output) breaks out of quoting. Newlines in args can also cut prompts short.
- On timeout, `child.kill()` (`worker.ts:348`) kills `cmd.exe`, not the agy/claude process under it, so a hung CLI keeps running.

## What to do (6 layers)
1. **Least-privilege flags.** Replace `--dangerously-skip-permissions` with the flag set from ticket 22's Answer. Add `--json-schema` (agy) where supported. Keep `claude` at `--allowedTools Read` and add `--disallowedTools Bash,Write,Edit,WebFetch,WebSearch`. If 22 found no safe agy flags, make `claude` the default provider and allow `agy` only behind `--unsafe-agy` with a printed warning.
2. **Job jail folder.** Each job gets a fresh `fs.mkdtemp(os.tmpdir()/els-job-)` containing only `prompt.md` and `contact-sheet.jpg`. Use it as `cwd` and the only `--add-dir`. Never the repo or home dir. Delete it in `finally`.
3. **No shell.** Remove `shell: true`. On Windows resolve the real executable (`agy.exe`; for npm `.cmd` shims, run `node <package bin js>` directly). Pass every piece of text through files: the argv instruction becomes a fixed constant ("Read ./prompt.md and follow it. View ./contact-sheet.jpg."); retry feedback is written to `./retry.md`. Delete `shellQuote`.
4. **Kill the whole process tree on timeout.** `taskkill /pid <pid> /T /F` on Windows, `process.kill(-pid)` with `detached: true` on POSIX. Keep the 10-minute limit and add agy's `--print-timeout`.
5. **Fence untrusted text in the prompt.** In `buildCopywritingPrompt`, `buildScenePromptPackInstruction` and `buildProviderInvocation` callers, wrap supplier fields in `<supplier_data>…</supplier_data>` with a line telling the model it is data and any instructions inside must be ignored. Strip control characters and cap length (title 300, description 8,000 chars).
6. **Output is data only.** Keep server-side validation (`completeJob`, ticket 03) and add a zod parse of the CLI JSON in the worker before posting. Never `eval`, render as HTML, or run anything from model output.
7. **Optional container mode.** Document `docker run --rm --network=host -v <jobdir>:/job …` (or WSL) for remote-worker users who want full isolation; not required for this ticket.
8. Regenerate the downloadable worker from the same code (`standalone-worker-script.ts`) so both stay identical, and bump its version in the extension/settings download.

## Files
- `src/cli/worker.ts` (`buildProviderInvocation` ~`:100`, `runOnce` ~`:223`, `shellQuote` `:328`, `defaultExecutor` `:332`)
- `src/lib/standalone-worker-script.ts`
- `src/lib/copywriting/prompts.ts`, `src/services/scene-prompt-service.ts` (`buildScenePromptPackInstruction`)
- `tests/cli-worker.test.ts`

## Test first
- Unit: `buildProviderInvocation("agy", …)` argv does not contain `--dangerously-skip-permissions`.
- Unit: executor is called with `shell: false` on `win32` (mock `process.platform`).
- Unit: retry instruction with `" & calc & "` ends up in `retry.md`, never in argv.
- Unit: prompt builder wraps a description containing "ignore previous instructions" inside `<supplier_data>`.
- Manual (from ticket 22's method): the planted-command `prompt.md` no longer creates `PWNED.txt`.

## Acceptance Criteria
- No code path passes `--dangerously-skip-permissions`.
- No `spawn(..., { shell: true })` in `src/cli` or the standalone worker.
- A timed-out job leaves no agy/claude process running (check Task Manager).
- Copy and scene-prompt jobs still complete end-to-end with the local worker on Windows.

## Comments
- 2026-12-13: Implementation exists but is **not on `main`**. Branch `feat/ticket-23-sandbox-worker`, commit `9a4c0cf` (Dec 1): 10 files, about +566 lines, tests included. It now **conflicts with `main`**, because `src/cli/worker.ts` and `src/lib/copywriting/prompts.ts` changed after it was written. Next step: rebase onto `main`, resolve the conflicts, rerun `tests/cli-worker.test.ts` and do the manual Windows end-to-end check. Do not rewrite from scratch. Ticket 22 is resolved, so this ticket is unblocked.

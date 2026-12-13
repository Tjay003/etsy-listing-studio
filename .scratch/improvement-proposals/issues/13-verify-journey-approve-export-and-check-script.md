# 13: Add a verify journey for Approve → Export ZIP, plus a `pnpm check` script

**Parent Spec:** [Improvement Proposals](../proposals.md) (P30)
**Blocked by:** none (needs the verify skill from PR #1, branch `chore/verify-skill`)
**Status:** `ready-for-agent`
**Estimated Effort:** Medium

## Problem
The verify skill (`.claude/skills/verify-etsy-studio/`) has journeys for harvest, catalog trash, studio queue, scrubber, admin credits and, since the P09 fix, `studio-approve-price`. None covers the export step, where the money and photo-order bugs live (P11, P19). A static gate also exists only as the pre-commit hook. There is no single command an agent can run before pushing.

## What to do
1. New journey `scripts/journeys/studio-approve-export.mjs` plus `features/studio-approve-export.md` and a README index entry. Steps:
   - Seed through the real UI: drop a photo in Harvest (reuse the harvest journey's steps or `ctx.photo`). Create a draft and scene directly in the DB only if the UI can't do it without a worker or paid API, and say so in Gotchas.
   - Approve in Studio with a typed price.
   - Assert in the DB: product `status = "approved"` and the typed `quotation_price`.
   - Export the listing pack from the UI and save the download under `downloads/`.
   - Assert the ZIP holds the expected files, the photos carry no EXIF (use `sharp`), and the copy file matches the approved draft.
   - Do not call the Sheets webhook. It needs a real https Apps Script URL. Note that in Gotchas.
2. If the pack export fails because of size (P19, 4.5 MB on Vercel), local dev won't show it. Say in Gotchas that this journey does not cover the Vercel limit.
3. Add `"check": "pnpm lint && pnpm typecheck && pnpm extension:check && pnpm test:unit"` to `package.json`, matching what the pre-commit hook runs. Mention it in `AGENTS.md` or `MEMORY.md` as the pre-push command. Do not install a pre-push hook in this ticket.

## Files
- `.claude/skills/verify-etsy-studio/scripts/journeys/studio-approve-export.mjs` (new)
- `.claude/skills/verify-etsy-studio/features/studio-approve-export.md` (new), `features/README.md`
- `package.json`

## Test first
- Run the journey: `node .claude/skills/verify-etsy-studio/scripts/drive.mjs studio-approve-export`. It must PASS, with evidence under `.verify-evidence/`.
- Break it on purpose once (for example assert a wrong price) to prove it can fail, then revert.

## Acceptance Criteria
- The journey passes on a branch that has PR #1 and PR #2 merged, and leaves a video, screenshots and `result.json` with the DB and ZIP facts.
- `corepack pnpm check` runs and exits 0 on a clean tree.

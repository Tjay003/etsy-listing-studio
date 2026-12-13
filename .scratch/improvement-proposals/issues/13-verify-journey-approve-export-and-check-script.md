# 13: Add a verify journey for Approve → Export ZIP, plus a `pnpm check` script

**Parent Spec:** [Improvement Proposals](../proposals.md) (P30)
**Blocked by:** none (needs the verify skill from PR #1, branch `chore/verify-skill`)
**Status:** `resolved`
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

## Comments
- New journey `.claude/skills/verify-etsy-studio/scripts/journeys/studio-approve-export.mjs` with `features/studio-approve-export.md`, a `features/README.md` index entry and a row in the `SKILL.md` feature table. It drops a photo in Harvest, inserts one draft (v1) through the service role, drops two EXIF-carrying JPEGs into Studio's Batch Drop, types `18.50`, clicks `Approve v1`, then `Pack (.zip)`. It checks the product row (`approved`, `quotation_price` `18.50`), the draft (`approved`), and the ZIP: exactly `listing.json`, `listing.txt`, `scene-01-external_i2i_upload.jpeg` and `scene-02-external_i2i_upload.jpeg`. Both scenes decode as JPEG with no EXIF, and the copy files match the draft and price.
- Only the draft is seeded in the DB. Scenes go through the real Batch Drop, which scrubs and auto-approves them, so scene creation needs no worker or paid API. Gotchas cover the seeded draft, Sheets not being called, P19 (4.5 MB Vercel limit) not being covered, scene order not being asserted (the route reads scenes unordered), and 404 console noise from older verify products whose bytes live in another checkout.
- Ran it: PASS, evidence `.verify-evidence/2026-12-13T18-30-42-432Z-studio-approve-export/` (4 screenshots, `video.webm`, `downloads/listing-pack-006-….zip`, `result.json` with DB and ZIP facts). Broke it on purpose by asserting price `99.99`: FAIL `AssertionError: typed price saved` (`.verify-evidence/2026-12-13T18-31-12-559Z-studio-approve-export/`), then reverted.
- `package.json`: `"check": "pnpm lint && pnpm typecheck && pnpm extension:check && pnpm test:unit"` (same steps as the pre-commit hook). Mentioned in `MEMORY.md` Local Dev Commands as the pre-push gate. No pre-push hook. `corepack pnpm check` exits 0 (71 files, 485 tests).

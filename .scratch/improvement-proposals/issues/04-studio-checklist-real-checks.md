# 04: Make the Studio copy checklist show real results

**Parent Spec:** [Improvement Proposals](../proposals.md) (P10)
**Blocked by:** none
**Status:** `resolved`
**Estimated Effort:** Low
**Conflict note:** touches `copywriter-pane.tsx`, like tickets 08, 09 and 10. Do not build those in parallel.

## Problem
The checklist banner above the Studio editor always shows a green "✓ 0 banned phrases" and "✓ Category set", even when the category is empty. See `src/components/studio/copywriter-pane.tsx:942-949`: the `<Check>` icon has no condition. The pane already computes `liveIssues` with `validateCopywritingDraft` (`:274`), which reports `missing_category` and the banned-phrase codes (`src/lib/domain/contracts.ts`). Sellers trust this checklist, so a false green check is worse than none.

## What to do
1. Derive both items from `liveIssues`:
   - Banned phrases: count issues whose code is a banned-phrase code. Show "0 banned phrases" with `Check` when 0, else "N banned phrases" with `AlertTriangle`.
   - Category: `Check` + "Category set" when there is no `missing_category` issue, else `AlertTriangle` + "Category missing".
2. Reuse the exact icon and class pattern of the Title and Tags items above them. No new colors.
3. Confirm the banned-phrase codes in `contracts.ts` (generic and shop-level) and use exported constants if they exist, not string copies.

## Files
- `src/components/studio/copywriter-pane.tsx`

## Test first
Small pure helper (for example `checklistItems(liveIssues)` next to the pane, or in `src/lib/copywriting/`) with unit tests:
- empty category gives "Category missing"
- one banned phrase gives "1 banned phrase"
- clean draft gives both green

## Acceptance Criteria
- In Studio, clearing the Category field turns the item into a warning at once. Typing a shop-banned phrase in the description does the same for the banned-phrase item.

## Comments
- The banned-phrase and category items in the Studio checklist now come from `liveIssues` through a new pure helper, `checklistItems()` in `src/lib/copywriting/checklist.ts`. They use the same `Check`/`AlertTriangle` icon and class pattern as the Title and Tags items. No new colors.
- `contracts.ts` had no exported constants for these codes, so it now exports `SHOP_BANNED_PHRASE_CODE`, `MISSING_CATEGORY_CODE` and `BANNED_PHRASE_CODES`. The last one is made from `BUYER_COPY_BANNED_PATTERNS` codes plus the shop code. The validator uses these constants too, so the strings are written in one place only.
- Files: `src/lib/domain/contracts.ts`, `src/lib/copywriting/checklist.ts` (new), `src/components/studio/copywriter-pane.tsx`, `tests/unit/studio-checklist.test.ts` (new).
- Verified: the new test failed first (module missing), then passed with 4 cases: empty category, 1 shop phrase, generic plus shop phrase together, and clean draft. `contracts.test.ts` passes and `pnpm typecheck` is clean. I did not check this in a browser.

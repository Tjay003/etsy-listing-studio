# 04: Make the Studio copy checklist show real results

**Parent Spec:** [Improvement Proposals](../proposals.md) (P10)
**Blocked by:** none
**Status:** `ready-for-agent`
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

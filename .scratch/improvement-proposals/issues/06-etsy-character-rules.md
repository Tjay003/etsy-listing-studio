# 06: Enforce Etsy's character rules for titles and tags

**Parent Spec:** [Improvement Proposals](../proposals.md) (P01)
**Blocked by:** none
**Status:** `ready-for-agent`
**Estimated Effort:** Low

## Problem
The draft validator (`src/lib/domain/contracts.ts`, `validateCopywritingDraft`) checks only length, count, duplicates, banned phrases and price. The prompt rules (`src/lib/copywriting/prompts.ts:18-20`) cover length only. Etsy then rejects some "approved" copy at paste time ("tag contains invalid characters").

## Rules (confirm against Etsy's current Open API v3 `createDraftListing` docs before building)
- Tags may contain only letters, numbers, spaces, `-`, `'`, `™`, `©`, `®`. Invalid pattern: `/[^\p{L}\p{Nd}\p{Zs}\-'™©®]/u`.
- Titles may contain only letters, numbers, punctuation, math symbols, spaces, `™`, `©`, `®`. Invalid pattern: `/[^\p{L}\p{Nd}\p{P}\p{Sm}\p{Zs}™©®]/u`.
- In titles, `%`, `:`, `&` and `+` may each appear at most once.

## What to do
1. Add three `blocking` issues to `validateCopywritingDraft`:
   - `invalid_tag_characters` (field `tags`), naming the tag and the bad characters
   - `invalid_title_characters` (field `title`)
   - `title_symbol_repeated` (field `title`), naming the symbol
2. Add the rules to the copy prompt in `prompts.ts`, next to the length rules, so the model avoids them.
3. If `src/lib/copywriting/quality-eval.ts` has a per-rule scorecard, add the character check there too.

## Files
- `src/lib/domain/contracts.ts`
- `src/lib/copywriting/prompts.ts`
- maybe `src/lib/copywriting/quality-eval.ts`

## Test first
In `tests/unit/contracts.test.ts`, pair every rule with an allowed and a blocked case (CODING_STANDARDS §5):
- Tags: `"rose gold ring"` ok, `"mom's gift"` ok, `"café décor"` ok; `"gift & wrap"` blocked, `"50% off"` blocked, `"#boho"` blocked.
- Titles: `"Rose Gold Ring: Gift for Her"` ok; `"A: B: C"` blocked (two colons); `"Mug & Coaster & Spoon"` blocked; an emoji blocked.

## Acceptance Criteria
- A tag with `&` shows a blocking warning in Studio and Approve stays disabled.
- Existing valid drafts in tests still pass.

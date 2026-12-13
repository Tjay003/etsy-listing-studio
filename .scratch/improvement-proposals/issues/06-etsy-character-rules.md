# 06: Enforce Etsy's character rules for titles and tags

**Parent Spec:** [Improvement Proposals](../proposals.md) (P01)
**Blocked by:** none
**Status:** `resolved`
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

## Comments
- Rules confirmed against Etsy's help center (checked 2026-12-14): up to 13 tags, 20 characters each; tags allow letters, numbers and spaces, with `'` and `-` allowed inside a tag but not as its first character; title max 140 characters. `™ © ®` in tags and the title character set come from this ticket's Open API v3 `createDraftListing` patterns and were kept as written.
- `src/lib/domain/contracts.ts`: `validateCopywritingDraft` adds four `blocking` issues:
  - `invalid_tag_characters` (field `tags`): names the tag and each distinct bad character, e.g. `Tag "gift & wrap" contains characters Etsy does not allow: "&".`
  - `tag_invalid_start` (field `tags`): tag starts with `'` or `-` (the extra rule from the help center; a separate code so the message is clear).
  - `invalid_title_characters` (field `title`): names the bad characters (emoji, `$`, `★` and other symbols outside `\p{P}`/`\p{Sm}`).
  - `title_symbol_repeated` (field `title`): one issue per symbol of `%`, `:`, `&`, `+` used more than once, naming the symbol.
  The patterns are exported (`ETSY_TAG_INVALID_CHARS`, `ETSY_TITLE_INVALID_CHARS`, `ETSY_TITLE_SINGLE_USE_SYMBOLS`) plus `hasValidEtsyTagCharacters(tag)`.
- `src/lib/copywriting/prompts.ts`: the title and tag lines of the ETSY LIMITS section now state the character rules, the once-only symbols and the no-leading `-`/`'` rule.
- `src/lib/copywriting/quality-eval.ts`: the `tag_slots` check counts only tags that pass the character rules, so a draft with a rejected tag no longer scores 13/13.
- Studio: `copywriter-pane.tsx` already disables Approve on any live `blocking` issue, so a tag with `&` blocks Approve with no UI change.
- Behavior to know: the worker and Cloud copy jobs also run this validator. A model draft with e.g. `&` in a tag now fails validation (the worker gets one feedback retry; the Cloud path fails the job with 422 and charges nothing) instead of being saved. The prompt change should make that rare.
- Tests (red first): `tests/unit/contracts.test.ts` pairs every rule with allowed and blocked cases: tags `rose gold ring`, `mom's gift`, `café décor`, `t-shirt`, `Brand™ mug` ok; `gift & wrap`, `50% off`, `#boho`, `mug, cup`, emoji blocked; `-boho decor`, `'90s style` blocked for the start rule; titles `Rose Gold Ring: Gift for Her` ok; `A: B: C`, `Mug & Coaster & Spoon`, `50% Off 20% Extra`, `Mug + Coaster + Spoon` blocked; emoji, `★`, `$` blocked. `tests/unit/quality-eval.test.ts`: a rejected tag does not fill a slot. Existing valid drafts still pass. `pnpm typecheck` and eslint clean.
- Not checked in a browser (no dev server in this lane).

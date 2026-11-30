# 15: Validate manual draft edits

**Parent Spec:** [Audit Hardening](../spec.md)
**Blocked by:** 06
**Status:** `resolved`
**Audit ref:** M7
**Estimated Effort:** Low

## Problem
`PATCH .../drafts/[draftId]` saves whatever the client sends:
- no Etsy limits (title ≤ 140 chars, ≤ 13 tags, each ≤ 20 chars, banned language);
- `tags` items are not type-checked (numbers or objects are stored);
- editing an `approved` Listing Draft keeps it `approved`, so unreviewed text can be synced to Sheets;
- an empty body sends `update({})`.

## What to do
1. zod schema: `title` string ≤ 140, `description` string, `category` string, `tags` array of strings ≤ 13, each trimmed, non-empty, ≤ 20 chars. At least one field required.
2. Run `validateCopywritingDraft` with the shop's `banned_language`; return 422 with the blocking issues, store the non-blocking ones in `validation_issues`.
3. If the draft was `approved` and any field changed, set `review_status = 'needs_review'` and tell the UI (the copy pane shows "Edited — approve again").

## Files
- `src/app/api/workspaces/[workspaceId]/products/[productId]/drafts/[draftId]/route.ts`
- `src/components/studio/copywriter-pane.tsx`

## Test first
- Unit: 14 tags → 422; 25-char tag → 422; editing an approved draft → `needs_review`.

## Acceptance Criteria
- A saved draft always passes the same rules as an AI-generated one.

## Comments
- PATCH route validates with zod (title <=140, tags <=13 strings, each trimmed 1-20 chars, at least one field; 422 otherwise), then runs `validateCopywritingDraft` on the merged draft with the shop's `banned_language`: blocking issues -> 422 `{ error, issues }`, warnings saved to `validation_issues`.
- An approved draft whose fields actually change goes to `needs_review`; the response has `reapprovalRequired` and the copy pane shows "Edited — approve again" (toast + status text, no styling changes).
- The whole merged draft is validated, so an old draft that already broke a rule can't be saved until that rule is fixed too.
- Test: `tests/unit/draft-patch-route.test.ts`.

## Review fixes (tickets 07–20)

- Draft POST (manual create) now runs the same validate-before-write as PATCH through `src/services/draft-edit-validation.ts`: Etsy limits, then shop banned phrases. Blocking issues return 422 with `issues`, and warnings are stored in `validation_issues`.

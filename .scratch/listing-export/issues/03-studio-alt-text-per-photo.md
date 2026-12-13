# 03: Studio: alt-text box per approved photo with a template default

**Parent Spec:** [Listing Export](../spec.md) (decisions F1–F4)
**Blocked by:** 01, 02 (02 edits the same files: `scene-studio-pane.tsx`, `scene-generation-service.ts`; it also provides `sceneLabel`)
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `studio`, `ui`, `api`
**Estimated Effort:** Medium (2 h)

## Problem
Etsy asks for alt text on every listing photo, max 250 characters. The app has no place for it. The owner decided:
- One editable box per approved photo.
- The default is built **without AI**, from the listing title + the photo's scene name, so AI and credit cost do not change (ADR-0004).
- Stored per Scene Variant in `scene_variants.alt_text`, added by ticket 01.

Etsy itself fills a blank alt text with AI.

## What to do
1. **Pure helpers.** New `src/lib/domain/alt-text.ts`, client-safe:
   - `ALT_TEXT_MAX = 250`.
   - `defaultAltText({ listingTitle, presetKey, position })` returns `"<listingTitle> – <label>"`. The label is `sceneLabel(presetKey, position)` from `photo-order.ts`. The generic label for position > 1 becomes `photo <position>`. Collapse whitespace, cut to ≤ 250 characters at a word boundary, and never end with a dangling dash. An empty title gives just the label.
   - `resolveAltText(stored, ctx)`: `null` → `defaultAltText(ctx)`; `""` → `""` (the Operator chose blank, so Etsy fills it); otherwise the stored text trimmed.
2. **Server.**
   - New `setVariantAltText(db, { workspaceId, productId, variantId, altText })` in `src/services/scene-generation-service.ts`. `altText` is a string or `null`. Trim it. Over 250 characters throws `ValidationError`. Scope the update by workspace, product and id; a missing row throws `NotFoundError`.
   - Extend `PATCH .../scenes/[variantId]` (`route.ts:9-38`). Accept `alt_text` (string | null) and/or `approved`. Return 400 when neither is present. Validate with zod. Return the updated variant.
3. **Studio UI** (`src/components/studio/scene-studio-pane.tsx`). On each item of the "Gallery order" strip from ticket 02, or under each approved card in the grid, whichever reads better:
   - A `<label htmlFor>`ed textarea "Alt text", with `maxLength={250}` and an `n/250` counter.
   - Value: the stored text. When the stored value is `null`, show the computed default as a real value marked "default", so the Operator sees what will be exported.
   - Save on blur, only if the value changed. An error toast rolls the value back.
   - A small "Reset to default" button sends `alt_text: null`.
   - Hint text: "Leave empty to let Etsy write it."
   - New prop `listingTitle` on `SceneStudioPaneProps` (`:109-120`). It is passed from `src/app/(app)/studio/[productId]/studio-view.tsx` (~`:370`): the approved draft title, else the latest draft title, else the Source Product title.
4. Add **Alt Text** to `GLOSSARY.md`: "Per-photo descriptive text for Etsy, max 250 characters; template default, Operator-editable, blank lets Etsy generate it."

## Files
- new `src/lib/domain/alt-text.ts`
- `src/services/scene-generation-service.ts`
- `src/app/api/workspaces/[workspaceId]/products/[productId]/scenes/[variantId]/route.ts`
- `src/components/studio/scene-studio-pane.tsx`
- `src/app/(app)/studio/[productId]/studio-view.tsx`
- `GLOSSARY.md`
- verify journey `studio-approve-export.{md,mjs}`

Sequential: ticket 04 builds on `alt-text.ts` and edits the same journey.

## Tests (write first)
- **Unit** `tests/unit/alt-text.test.ts`, red first:
  - The default for a known preset, a drop-back at position 1 ("main photo"), and a drop-back at position 3 ("photo 3").
  - A 140-character title stays ≤ 250 and is cut on a word boundary.
  - An empty title.
  - `resolveAltText`: `null` → default, `""` → `""`, `"  x "` → `"x"`.
- **Integration** `tests/integration/scene-api-routes.test.ts`:
  - PATCH `alt_text` saves.
  - 251 characters → 400.
  - `null` resets.
  - A body with neither field → 400.
  - The existing approval PATCH still works.
  - Another workspace → 404.
- **Verify journey:**
  - Type `Brass lamp on oak desk` into the first photo's alt-text box and blur.
  - Assert `alt_text` in the DB.
  - Leave the second photo untouched and assert its `alt_text` is `null`.

## Acceptance criteria
- Every approved photo shows a filled alt-text box. No AI call is made: the network panel shows no `/jobs` or provider request.
- An edit survives a reload. "Reset to default" brings back the template text. Clearing the box saves `""`.
- Typing past 250 characters is not possible, and the server refuses it too.

## Verification
Local Supabase only, with ticket 01 applied locally. Never use `.env.local`. Run `corepack pnpm check`, the integration file, and the `studio-approve-export` journey.

# 02: Billing-Free Mode & AI Scene Generation Feature Gate

**Parent Spec:** [Local Testing & Launch Readiness Spec](./spec.md)
**Status:** `ready-for-agent`
**Model Hint:** `flash` (small, well-scoped vertical slice)

## What to build
1. **Feature Flags Helper (`src/lib/feature-flags.ts`)**:
   - `isBillingEnabled()`: returns `process.env.BILLING_ENABLED === "true"`.
   - `getAiCapabilities()`: checks `OPENAI_API_KEY`, `GEMINI_API_KEY || GOOGLE_API_KEY`, and `ENABLE_MOCK_SCENES === "true"`. Returns `{ scenesEnabled, openaiScenesEnabled, nanobananaScenesEnabled, copywritingApiEnabled }`.
2. **Billing-Free Mode (`BILLING_ENABLED=false`)**:
   - Bypass credit deduction/insufficient-balance errors in `scene-generation-service.ts` and `copywriting-service.ts` when `!isBillingEnabled()` (preserve full deduction behavior in `credit-wallet-service` unit/integration tests when `BILLING_ENABLED=true` or tested directly).
   - Hide the top-bar `Credit Wallet` pill (`layout.tsx`), hide or show a clean "Billing Disabled (Free Mode)" state on `/credits` (`credits/page.tsx`) and nav (`nav-links.tsx`), and hide credit cost labels (`1 cr`, `16 credits`) in `CopywriterPane`, `SceneStudioPane`, `HarvestClientView`, and `ShopProfilesPage`.
3. **AI Scene Generation Disable Gate (`scenesEnabled === false`)**:
   - In `POST /api/workspaces/[workspaceId]/products/[productId]/scenes`, if `!getAiCapabilities().scenesEnabled && process.env.NODE_ENV !== "test"`, return HTTP `503` with `{ error: "AI Scene Generation is currently disabled. Add OPENAI_API_KEY or GEMINI_API_KEY to enable." }`.
   - Pass `aiCapabilities` & `billingEnabled` into `StudioView` -> `SceneStudioPane` and `/harvest` -> `HarvestClientView`.
   - Disable the `"Generate Scenes"` button in `SceneStudioPane` and `"Also generate 4 scenes each"` checkbox in `HarvestClientView` with a clear status badge/tooltip explaining that adding `OPENAI_API_KEY` or `GEMINI_API_KEY` automatically re-enables it.

## Acceptance Criteria
- [ ] With `BILLING_ENABLED` unset/`false`, no credit pill or `[PRICE]` buy buttons appear in the app UI, and copywriting/scene endpoints never fail with `402 Insufficient credits`.
- [ ] With `OPENAI_API_KEY` and `GEMINI_API_KEY` unset, the Scene Studio Generate button is visibly disabled with clear instructions, and `POST .../scenes` does not emit fake SVG scenes in dev/prod.
- [ ] Setting `OPENAI_API_KEY` or `GEMINI_API_KEY` re-enables Scene Generation automatically; setting `BILLING_ENABLED=true` restores the Credit Wallet UI and deductions.
- [ ] Existing unit & integration tests continue to pass (`pnpm test`, `pnpm typecheck`).

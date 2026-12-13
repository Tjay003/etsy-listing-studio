# 01: Add `position` and `alt_text` to Scene Variants (one migration)

**Parent Spec:** [Listing Export](../spec.md) (decisions B1, F2)
**Blocked by:** none
**Status:** ready-for-agent
**Labels:** `ready-for-agent`, `schema`, `migration`
**Estimated Effort:** Low (about 1 h)

## Problem
`scene_variants` cannot store a photo's place in the gallery or its alt text (`supabase/migrations/20261110000001_core_schema.sql:113-131`). Gallery Order (B) and Alt Text (F) both need a column. The owner decided both columns go into **one** additive migration.

## Migration rules (read first)
- **Never run this ticket in parallel with any other schema work.** No other open ticket may touch `supabase/migrations/` while this one is in progress.
- **Additive only.** Add nullable columns, checks and one index. Do not drop, rename or retype anything.
- **Production order.** The owner applies it with `npx supabase db push` **before** merging any code that reads `position` or `alt_text` (tickets 02, 03, 04, 10, 11). This ticket's own code changes only add optional type fields, so it is safe to merge first.
- After the push, add the file name to the "Applied Migrations" line in `MEMORY.md`.

## What to do
1. New file `supabase/migrations/20261215000001_scene_variant_gallery_position_alt_text.sql`:
   - `alter table public.scene_variants add column if not exists position integer, add column if not exists alt_text text;`
   - Checks: `scene_variants_position_positive check (position is null or position >= 1)` and `scene_variants_alt_text_len check (alt_text is null or char_length(alt_text) <= 250)`. Wrap them in a `do $$ … $$` block that skips a constraint which already exists, so re-running is harmless.
   - Backfill **approved** rows only, by created order, 1..n per product:
     `with ranked as (select id, row_number() over (partition by product_id order by created_at, id) as rn from public.scene_variants where approved) update public.scene_variants sv set position = ranked.rn from ranked where sv.id = ranked.id and sv.position is null;`
   - Leave unapproved rows `null`.
   - `create index if not exists scene_variants_product_position_idx on public.scene_variants (product_id, position);`
   - No new SQL functions. RLS is unchanged: `scene_variants_all` (`core_schema.sql:240`) covers the new columns.
2. Apply locally: `corepack pnpm db:migrate:local`. Then regenerate types: `corepack pnpm db:types` (updates `src/lib/database.types.ts:442-517`).
3. Add `position: number | null` and `alt_text: string | null` to:
   - `SceneVariantRecord` (`src/services/scene-generation-service.ts:31-48`)
   - `ListingExportVariant` (`src/services/listing-pack-export-service.ts:36-46`, as optional fields)

   No behavior change in this ticket.

## Files
- new `supabase/migrations/20261215000001_scene_variant_gallery_position_alt_text.sql`
- `src/lib/database.types.ts` (generated)
- `src/services/scene-generation-service.ts` (type only)
- `src/services/listing-pack-export-service.ts` (type only)
- new `tests/integration/scene-variant-gallery-columns.test.ts`

## Tests (write first, red before the migration is applied)
- Integration test, `tests/integration/scene-variant-gallery-columns.test.ts`, local Supabase and service role:
  - An insert with `alt_text` of 250 characters succeeds.
  - 251 characters fails with a check violation.
  - `position = 0` fails.
  - `position = null` and `alt_text = null` succeed.
  - A member of another workspace cannot read or update the new columns. Follow the `tests/integration/rls-tenant-tables.test.ts` pattern.
- `tests/unit/sql-security-guardrails.test.ts` and `tests/integration/rls-tenant-tables.test.ts` still pass unchanged.

## Acceptance criteria
- `corepack pnpm db:migrate:local` applies cleanly on a local DB that already has data, and a second run does nothing.
- On that DB, `select product_id, position from scene_variants where approved order by product_id, position` shows 1..n per product with no gaps or duplicates.
- `select count(*) from scene_variants where not approved and position is not null` returns 0.
- `corepack pnpm typecheck` and `corepack pnpm check` pass.

## Verification
Local Supabase only (`corepack pnpm db:start`, port 55421). Never point tests or `db:types` at `.env.local`; it is production. Do not run `supabase db reset` on the shared local stack. Do not push to production. That is the owner's step.

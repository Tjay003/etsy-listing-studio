# Verify-skill findings

**Status:** `ready-for-agent` (tickets 01–03), `needs-triage` (ticket 04)
**Source:** first full run of the `verify-etsy-studio` browser skill (2026-12-13), evidence in `.verify-evidence/` (gitignored, local only).

## Problem
Driving every mapped feature in a real browser against local Supabase surfaced four issues the unit and integration suites never caught:

1. `/admin` loads every row with a plain PostgREST select. `supabase/config.toml` caps each query at `max_rows = 1000`, so lists, totals and per-workspace stats go silently wrong past 1,000 rows.
2. A React hydration warning, `Extra attributes from the server: style`, fires on most app pages.
3. The desktop Catalog table's select buttons have no accessible name and expose no checked state.
4. Photos a seller drops into Harvest are stored with their original EXIF (camera, GPS). Exports are scrubbed; storage is not.

## Tickets
- [01 Admin: server-side pagination and SQL aggregates](issues/01-admin-server-side-pagination.md)
- [02 Fix the `style` hydration warning](issues/02-hydration-style-warning.md)
- [03 Catalog: accessible select checkboxes](issues/03-catalog-select-checkbox-a11y.md)
- [04 Decide: strip EXIF from raw uploads?](issues/04-decide-exif-on-raw-uploads.md)

## Testing seams
- `listAdminWorkspaces` / `getAdminSummary` in `src/services/admin-credits-service.ts` (integration tests against local Supabase).
- The verify skill journeys in `.claude/skills/verify-etsy-studio/scripts/journeys/` (`admin-credit-grant.mjs`, `catalog-details-and-trash.mjs`, `harvest-photo-drop.mjs`). Each journey records console errors in `result.json` under `problems`.

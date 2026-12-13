# 14 – Catalog search: escape the text before it goes into the PostgREST filter

**Parent Spec:** ../proposals.md (found during the P-series review; not a numbered proposal)
**Blocked by:** none
**Status:** resolved
**Labels:** bug
**Estimated Effort:** S

## Problem
`listProducts` in `src/services/ingest-service.ts:761-767` pastes the raw search text into a PostgREST `or()` filter string:

```ts
query = query.or(`title.ilike.%${s}%,source_key.ilike.%${s}%,source_url.ilike.%${s}%`);
```

A search containing `,` `(` `)` `.` `:` or `"` changes the filter grammar: the query errors ("Failed to list products") or matches the wrong rows. `%`, `_` and `\` act as LIKE wildcards instead of literal text. Searching for a supplier URL (which contains `.` and `:`) is a normal action, so sellers hit this.

The `.eq("workspace_id")` and `.eq("shop_profile_id")` filters are ANDed outside the `or()`, and RLS applies, so this is not a cross-tenant leak. It is a correctness bug.

## Fix
- Add a small helper (e.g. `src/lib/postgrest-search.ts`) that turns user text into a safe `ilike` pattern for use inside `or()`:
  - escape LIKE wildcards `\` `%` `_` with a backslash
  - wrap the value in double quotes and escape `"` and `\` inside it, per PostgREST's reserved-character rules for `or()` values
- Use it in `listProducts`. Check for other `.or(` calls built from user input in `src/` and fix them the same way.

## Acceptance Criteria
- Unit test for the helper: plain text, `a,b`, `(x)`, `https://www.example.com/item?id=1`, `50%`, `a_b`, `say "hi"` and a backslash all give the expected filter string.
- Red first: a unit test showing that the current string building breaks on `,` / `)`.
- Searching for a full supplier URL finds that product. This can be an integration test, if local Supabase runs.
- No change to results for plain-word searches.

## Comments

**Resolved.**

What changed:
- New helper `ilikeContainsFilter(columns, search)` in `src/lib/postgrest-search.ts`. It escapes LIKE wildcards (`\` `%` `_` get a backslash, Postgres's default LIKE escape), then wraps the pattern in double quotes and escapes `"` and `\` inside them. This follows the PostgREST URL grammar docs: reserved characters (`,` `.` `:` `*` `(` `)`) need double quotes, and `\"` / `\\` escape a quote / backslash inside them.
- `listSourceProducts` in `src/services/ingest-service.ts` now builds its `or()` filter with the helper. It was the only `.or(` call in `src/`.
- Plain-word searches give the same pattern as before (`%word%`), only quoted, so results do not change.

Known limit: PostgREST turns `*` in a like pattern into `%`, even inside quotes, and has no escape for it. A `*` in a search still acts as a wildcard. It no longer breaks the filter.

Files:
- `src/lib/postgrest-search.ts` (new)
- `src/services/ingest-service.ts`
- `tests/unit/postgrest-search.test.ts` (new)

Verification:
- Red first: the `listSourceProducts search` tests failed on the old string building for `a,b` (split into extra conditions), `(x)` and a full supplier URL (reserved characters outside quotes).
- Green: 13/13 in `tests/unit/postgrest-search.test.ts`. They cover plain text, `a,b`, `(x)`, a URL, `50%`, `a_b`, `say "hi"` and a backslash, plus a check that parses the result the way PostgREST does.
- `tsc --noEmit` and eslint are clean. The pre-commit hook passed.
- No integration test against PostgREST: local Supabase was not running.

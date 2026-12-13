# 14 – Catalog search: escape the text before it goes into the PostgREST filter

**Parent Spec:** ../proposals.md (found during the P-series review; not a numbered proposal)
**Blocked by:** none
**Status:** ready-for-agent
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

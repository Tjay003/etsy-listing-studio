/**
 * Build a PostgREST `or()` filter body that matches rows where any of the
 * given columns contains `search` as literal text (case-insensitive).
 *
 * Two layers of escaping, applied in this order:
 * 1. LIKE: `\`, `%` and `_` get a backslash so they match themselves
 *    (backslash is Postgres's default LIKE escape character).
 * 2. PostgREST: the value is wrapped in double quotes so reserved
 *    characters (`,` `.` `:` `(` `)`) stay inside the value, and `"` and `\`
 *    inside the quotes get a backslash.
 *
 * Note: PostgREST treats `*` in a like pattern as `%`, even when quoted, so a
 * `*` in the search still acts as a wildcard.
 */
export function ilikeContainsFilter(columns: readonly string[], search: string): string {
  const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const value = `"${pattern.replace(/[\\"]/g, "\\$&")}"`;
  return columns.map((column) => `${column}.ilike.${value}`).join(",");
}

import { describe, expect, it } from "vitest";
import { ilikeContainsFilter } from "@/lib/postgrest-search";
import { listSourceProducts } from "@/services/ingest-service";

/**
 * Split an or() body the way PostgREST does: on commas that are not inside
 * a double-quoted value. Inside quotes, a backslash escapes the next char.
 * Returns each condition as [column, operator, unquoted value].
 */
function parseOrBody(body: string): Array<[string, string, string]> {
  const parts: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inQuotes && ch === "\\") {
      current += ch + body[i + 1];
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === "," && !inQuotes) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);

  return parts.map((part) => {
    const match = /^([a-z_]+)\.([a-z]+)\.(.*)$/.exec(part);
    if (!match) throw new Error(`malformed condition: ${part}`);
    const [, column, operator, raw] = match;
    if (raw.startsWith('"') && raw.endsWith('"')) {
      return [column, operator, raw.slice(1, -1).replace(/\\(.)/g, "$1")];
    }
    // PostgREST docs: reserved characters must be inside double quotes.
    if (/[,.:()"]/.test(raw)) throw new Error(`unquoted reserved character in: ${raw}`);
    return [column, operator, raw];
  });
}

describe("ilikeContainsFilter", () => {
  it.each([
    ["plain text", "hello", String.raw`"%hello%"`],
    ["a comma", "a,b", String.raw`"%a,b%"`],
    ["parentheses", "(x)", String.raw`"%(x)%"`],
    [
      "a supplier URL",
      "https://www.example.com/item?id=1",
      String.raw`"%https://www.example.com/item?id=1%"`,
    ],
    ["a percent sign", "50%", String.raw`"%50\\%%"`],
    ["an underscore", "a_b", String.raw`"%a\\_b%"`],
    ["double quotes", 'say "hi"', String.raw`"%say \"hi\"%"`],
    ["a backslash", String.raw`a\b`, String.raw`"%a\\\\b%"`],
  ])("quotes and escapes %s", (_label, search, expectedValue) => {
    expect(ilikeContainsFilter(["title"], search)).toBe(`title.ilike.${expectedValue}`);
  });

  it("builds one condition per column, joined by commas", () => {
    expect(ilikeContainsFilter(["title", "source_key"], "mug")).toBe(
      `title.ilike."%mug%",source_key.ilike."%mug%"`
    );
  });

  it("keeps each condition's LIKE pattern literal after PostgREST parsing", () => {
    const parsed = parseOrBody(ilikeContainsFilter(["title", "source_url"], "50%_off, (x)"));
    expect(parsed).toEqual([
      ["title", "ilike", String.raw`%50\%\_off, (x)%`],
      ["source_url", "ilike", String.raw`%50\%\_off, (x)%`],
    ]);
  });
});

describe("listSourceProducts search", () => {
  function makeDb() {
    const orCalls: string[] = [];
    const query: Record<string, unknown> = {};
    for (const method of ["select", "eq", "is", "not", "order"]) {
      query[method] = () => query;
    }
    query.or = (filter: string) => {
      orCalls.push(filter);
      return query;
    };
    query.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
    const db = { from: () => query };
    return { db: db as never, orCalls };
  }

  it.each(["a,b", "(x)", "https://www.example.com/item?id=1"])(
    "keeps the search %s as exactly three conditions",
    async (search) => {
      const { db, orCalls } = makeDb();
      await listSourceProducts(db, { workspaceId: "w", shopProfileId: "s", search });

      expect(orCalls).toHaveLength(1);
      const parsed = parseOrBody(orCalls[0]);
      expect(parsed.map(([column, op]) => `${column}.${op}`)).toEqual([
        "title.ilike",
        "source_key.ilike",
        "source_url.ilike",
      ]);
      for (const [, , value] of parsed) {
        expect(value).toBe(`%${search}%`);
      }
    }
  );
});

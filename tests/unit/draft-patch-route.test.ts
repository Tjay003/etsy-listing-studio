import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api-auth", () => ({
  getApiAuthContext: vi.fn(),
}));

import { getApiAuthContext } from "@/lib/api-auth";
import { PATCH } from "@/app/api/workspaces/[workspaceId]/products/[productId]/drafts/[draftId]/route";
import { POST } from "@/app/api/workspaces/[workspaceId]/products/[productId]/drafts/route";

type Row = Record<string, unknown>;

/**
 * Minimal Supabase stand-in: each table holds rows, `eq` filters them,
 * `update` merges the payload into every matching row.
 */
function fakeDb(tables: Record<string, Row[]>) {
  const updates: Array<{ table: string; payload: Row }> = [];
  const inserts: Array<{ table: string; row: Row }> = [];
  function from(table: string) {
    const filters: Array<[string, unknown]> = [];
    let payload: Row | null = null;
    let insertRow: Row | null = null;
    const matching = () =>
      (tables[table] ?? []).filter((row) =>
        filters.every(([col, val]) => row[col] === val)
      );
    const builder = {
      select: () => builder,
      update: (p: Row) => {
        payload = p;
        return builder;
      },
      insert: (row: Row) => {
        insertRow = row;
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      eq: (col: string, val: unknown) => {
        filters.push([col, val]);
        return builder;
      },
      maybeSingle: async () => run(),
      single: async () => {
        const res = await run();
        return res.data ? res : { data: null, error: { message: "no rows" } };
      },
    };
    async function run() {
      if (insertRow) {
        const row = { id: `${table}-${inserts.length + 1}`, ...insertRow };
        inserts.push({ table, row });
        (tables[table] ??= []).push(row);
        return { data: row, error: null };
      }
      const rows = matching();
      if (payload) {
        updates.push({ table, payload });
        for (const row of rows) Object.assign(row, payload);
      }
      return { data: rows[0] ?? null, error: null };
    }
    return builder;
  }
  return { client: { from } as never, updates, inserts };
}

function approvedDraft(overrides: Row = {}): Row {
  return {
    id: "draft-1",
    workspace_id: "ws-1",
    product_id: "prod-1",
    title: "Brass Candle Holder",
    description: "Solid brass candle holder for the dining table.",
    category: "Home & Living > Candle Holders",
    tags: ["brass candle", "candle holder"],
    review_status: "approved",
    validation_issues: [],
    ...overrides,
  };
}

let db: ReturnType<typeof fakeDb>;

function setup(draft: Row = approvedDraft(), bannedLanguage = "") {
  db = fakeDb({
    listing_drafts: [draft],
    source_products: [{ id: "prod-1", workspace_id: "ws-1", shop_profile_id: "shop-1" }],
    shop_profiles: [{ id: "shop-1", banned_language: bannedLanguage }],
  });
  vi.mocked(getApiAuthContext).mockResolvedValue({
    client: db.client,
    user: { id: "user-1", email: "" },
    workspaceId: "ws-1",
    activeShopId: "shop-1",
    authMethod: "cookie",
  } as never);
}

async function patch(body: unknown) {
  const req = new Request("http://localhost/api/x", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  const res = await PATCH(req, {
    params: Promise.resolve({ workspaceId: "ws-1", productId: "prod-1", draftId: "draft-1" }),
  });
  return { status: res.status, data: await res.json() };
}

describe("PATCH listing draft", () => {
  beforeEach(() => setup());

  it("rejects more than 13 tags with 422 and saves nothing", async () => {
    const tags = Array.from({ length: 14 }, (_, i) => `tag ${i}`);
    const { status } = await patch({ tags });
    expect(status).toBe(422);
    expect(db.updates).toHaveLength(0);
  });

  it("rejects a tag longer than 20 characters with 422", async () => {
    const { status } = await patch({ tags: ["a".repeat(25)] });
    expect(status).toBe(422);
    expect(db.updates).toHaveLength(0);
  });

  it("rejects non-string tags and an empty body", async () => {
    expect((await patch({ tags: [42, { a: 1 }] })).status).toBe(422);
    expect((await patch({})).status).toBe(422);
    expect(db.updates).toHaveLength(0);
  });

  it("rejects a description with the shop's banned phrase, listing the blocking issue", async () => {
    setup(approvedDraft(), "best quality\n100% brand new");
    const { status, data } = await patch({
      description: "The best quality brass holder.",
    });
    expect(status).toBe(422);
    expect(data.issues).toEqual([
      expect.objectContaining({ code: "shop_banned_phrase_in_copy" }),
    ]);
    expect(db.updates).toHaveLength(0);
  });

  it("moves an edited approved draft back to needs_review", async () => {
    const { status, data } = await patch({ title: "Brass Taper Candle Holder" });
    expect(status).toBe(200);
    expect(data.draft.title).toBe("Brass Taper Candle Holder");
    expect(data.draft.review_status).toBe("needs_review");
    expect(data.reapprovalRequired).toBe(true);
  });

  it("keeps an approved draft approved when nothing actually changed", async () => {
    const { data } = await patch({ title: "Brass Candle Holder" });
    expect(data.draft.review_status).toBe("approved");
    expect(data.reapprovalRequired).toBe(false);
  });

  it("stores non-blocking issues in validation_issues", async () => {
    const wordy =
      "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen";
    const { status, data } = await patch({ title: wordy });
    expect(status).toBe(200);
    expect(data.draft.validation_issues).toEqual([
      expect.objectContaining({ code: "title_wordy", severity: "warning" }),
    ]);
  });

  it("returns 404 for a draft outside the product", async () => {
    setup(approvedDraft({ product_id: "other" }));
    expect((await patch({ title: "New" })).status).toBe(404);
  });
});

async function post(body: unknown) {
  const req = new Request("http://localhost/api/x", {
    method: "POST",
    body: JSON.stringify(body),
  });
  const res = await POST(req, { params: Promise.resolve({ workspaceId: "ws-1", productId: "prod-1" }) });
  return { status: res.status, data: await res.json() };
}

describe("POST listing draft (manual create)", () => {
  beforeEach(() => setup());

  const valid = {
    title: "Brass Candle Holder",
    description: "Solid brass candle holder for the dining table.",
    category: "Home & Living",
    tags: ["brass candle"],
  };

  it("rejects more than 13 tags or a 141-char title with 422 and writes nothing", async () => {
    const tags = Array.from({ length: 14 }, (_, i) => `tag ${i}`);
    expect((await post({ ...valid, tags })).status).toBe(422);
    expect((await post({ ...valid, title: "a".repeat(141) })).status).toBe(422);
    expect(db.inserts).toHaveLength(0);
  });

  it("rejects the shop's banned phrase with the blocking issue", async () => {
    setup(approvedDraft(), "best quality");
    const { status, data } = await post({ ...valid, description: "The best quality holder." });
    expect(status).toBe(422);
    expect(data.issues).toEqual([expect.objectContaining({ code: "shop_banned_phrase_in_copy" })]);
    expect(db.inserts).toHaveLength(0);
  });

  it("creates the draft and stores warnings in validation_issues", async () => {
    const wordy =
      "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen";
    const { status, data } = await post({ ...valid, title: wordy });
    expect(status).toBe(201);
    expect(data.draft).toMatchObject({ title: wordy, review_status: "draft" });
    expect(data.draft.validation_issues).toEqual([
      expect.objectContaining({ code: "title_wordy", severity: "warning" }),
    ]);
  });
});
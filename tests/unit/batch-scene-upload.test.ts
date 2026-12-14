import { describe, expect, it, vi } from "vitest";

vi.mock("@/services/image-metadata-scrubber", () => ({
  sanitizeImageBuffer: vi.fn(async (buf: Buffer) => ({
    sanitized_buffer: buf,
    audit: {
      width: 1024,
      height: 1024,
      format: "jpeg",
      originalBytes: buf.length,
      sanitizedBytes: buf.length,
      strippedMetadata: true,
    },
  })),
}));

vi.mock("@/services/storage-service", () => ({
  getStorageService: vi.fn(() => ({
    upload: vi.fn(async ({ key }: { key: string }) => ({
      publicUrl: `https://cdn.example.com/${key}`,
    })),
  })),
}));

import { uploadScrubbedScenesBatch } from "@/services/scene-prompt-service";

function createMockDb(existingPositions: Array<number | null> = []) {
  const sourceProductUpdates: Array<Record<string, unknown>> = [];
  // Approved scene rows the mock "stores": existing ones first, inserts appended in order.
  const rows: Array<Record<string, unknown>> = existingPositions.map((position, i) => ({
    id: `existing-${i}`,
    approved: true,
    position,
    created_at: `2026-01-01T00:00:0${i}Z`,
  }));

  const db = {
    from(table: string) {
      let mode: "select" | "insert" | "update" = "select";
      let insertPayload: Record<string, unknown> | null = null;
      let updatePayload: Record<string, unknown> | null = null;
      const filters: Record<string, unknown> = {};

      const chain = {
        select() {
          return chain;
        },
        insert(payload: Record<string, unknown>) {
          mode = "insert";
          insertPayload = payload;
          return chain;
        },
        update(payload: Record<string, unknown>) {
          mode = "update";
          updatePayload = payload;
          return chain;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          return chain;
        },
        is(column: string, value: unknown) {
          filters[`is:${column}`] = value;
          return chain;
        },
        maybeSingle() {
          if (table === "source_products") {
            return Promise.resolve({ data: { id: "prod-1" }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single() {
          if (mode === "insert" && table === "scene_variants" && insertPayload) {
            rows.push({ ...insertPayload, created_at: `2026-02-01T00:00:${String(rows.length).padStart(2, "0")}Z` });
            return Promise.resolve({ data: { ...insertPayload }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve: (val: { data?: unknown; error: { message: string } | null }) => void) {
          if (mode === "update" && table === "source_products" && updatePayload) {
            sourceProductUpdates.push(updatePayload);
            if ("updated_at" in updatePayload) {
              resolve({
                error: {
                  message:
                    "Could not find the 'updated_at' column of 'source_products' in the schema cache",
                },
              });
              return;
            }
            resolve({ error: null });
            return;
          }
          if (mode === "update" && table === "scene_variants" && updatePayload) {
            const row = rows.find((r) => r.id === filters.id);
            if (row && (!("is:position" in filters) || row.position === null)) Object.assign(row, updatePayload);
            resolve({ error: null });
            return;
          }
          if (mode === "select" && table === "scene_variants") {
            resolve({ data: rows.map((r) => ({ ...r })), error: null });
            return;
          }
          resolve({ data: [], error: null });
        },
      };

      return chain;
    },
  };

  return { db: db as never, sourceProductUpdates, rows };
}

describe("uploadScrubbedScenesBatch", () => {
  it("updates source_products with only valid columns (no updated_at)", async () => {
    const { db, sourceProductUpdates } = createMockDb();

    const variants = await uploadScrubbedScenesBatch(db, "ws-1", "prod-1", [
      { buffer: Buffer.from("fake-image"), filename: "flow-1.png" },
    ]);

    expect(variants).toHaveLength(1);
    expect(sourceProductUpdates).toEqual([{ edited_photos_ready: true }]);
  });

  it("appends drop-backs to the end of the Gallery Order in upload order", async () => {
    const { db, rows } = createMockDb([1, 3]);

    const variants = await uploadScrubbedScenesBatch(db, "ws-1", "prod-1", [
      { buffer: Buffer.from("a"), filename: "a.png" },
      { buffer: Buffer.from("b"), filename: "b.png" },
    ]);

    expect(variants.map((v) => v.position)).toEqual([4, 5]);
    expect(rows.map((r) => r.position)).toEqual([1, 3, 4, 5]);
    expect(variants.every((v) => v.approved)).toBe(true);
  });
});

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

  const db = {
    from(table: string) {
      let mode: "select" | "insert" | "update" = "select";
      let insertPayload: Record<string, unknown> | null = null;
      let updatePayload: Record<string, unknown> | null = null;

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
        eq() {
          return chain;
        },
        maybeSingle() {
          if (table === "source_products") {
            return Promise.resolve({ data: { id: "prod-1" }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single() {
          if (mode === "insert" && table === "scene_variants") {
            return Promise.resolve({ data: insertPayload, error: null });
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
          if (mode === "select" && table === "scene_variants") {
            resolve({ data: existingPositions.map((position) => ({ position })), error: null });
            return;
          }
          resolve({ data: [], error: null });
        },
      };

      return chain;
    },
  };

  return { db: db as never, sourceProductUpdates };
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
    const { db } = createMockDb([1, 3, null]);

    const variants = await uploadScrubbedScenesBatch(db, "ws-1", "prod-1", [
      { buffer: Buffer.from("a"), filename: "a.png" },
      { buffer: Buffer.from("b"), filename: "b.png" },
    ]);

    expect(variants.map((v) => v.position)).toEqual([4, 5]);
    expect(variants.every((v) => v.approved)).toBe(true);
  });
});

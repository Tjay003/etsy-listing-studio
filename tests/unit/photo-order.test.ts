import { describe, it, expect } from "vitest";
import {
  ETSY_MAX_PHOTOS,
  galleryFileName,
  orderGalleryPhotos,
  sceneLabel,
} from "@/lib/domain/photo-order";

function v(
  id: string,
  opts: { approved?: boolean; position?: number | null; created_at?: string } = {}
) {
  return {
    id,
    approved: opts.approved ?? true,
    position: opts.position ?? null,
    created_at: opts.created_at ?? "2026-12-01T00:00:00.000Z",
  };
}

describe("orderGalleryPhotos", () => {
  it("sorts by position ascending with nulls last", () => {
    const out = orderGalleryPhotos([
      v("a", { position: null }),
      v("b", { position: 2 }),
      v("c", { position: 1 }),
    ]);
    expect(out.map((x) => x.id)).toEqual(["c", "b", "a"]);
  });

  it("breaks ties by created_at, then id", () => {
    const out = orderGalleryPhotos([
      v("z", { position: null, created_at: "2026-12-02T00:00:00.000Z" }),
      v("y", { position: null, created_at: "2026-12-01T00:00:00.000Z" }),
      v("b", { position: 3, created_at: "2026-12-01T00:00:00.000Z" }),
      v("a", { position: 3, created_at: "2026-12-01T00:00:00.000Z" }),
    ]);
    expect(out.map((x) => x.id)).toEqual(["a", "b", "y", "z"]);
  });

  it("excludes unapproved variants and does not mutate the input", () => {
    const input = [v("a", { approved: false, position: 1 }), v("b", { position: 2 })];
    const out = orderGalleryPhotos(input);
    expect(out.map((x) => x.id)).toEqual(["b"]);
    expect(input.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("exposes Etsy's photo limit", () => {
    expect(ETSY_MAX_PHOTOS).toBe(20);
  });
});

describe("galleryFileName", () => {
  it("always names index 1 01-main.jpg whatever the label", () => {
    expect(galleryFileName(1, "Hand-held lifestyle")).toBe("01-main.jpg");
    expect(galleryFileName(1, "photo")).toBe("01-main.jpg");
  });

  it("slugs and pads later photos", () => {
    expect(galleryFileName(2, "Hand-held lifestyle")).toBe("02-hand-held-lifestyle.jpg");
    expect(galleryFileName(10, "photo")).toBe("10-photo.jpg");
    expect(galleryFileName(3, "Marble & wood hero", "png")).toBe("03-marble-wood-hero.png");
  });

  it("caps the slug at 40 characters and falls back to photo", () => {
    const name = galleryFileName(4, "a".repeat(60));
    expect(name).toBe(`04-${"a".repeat(40)}.jpg`);
    expect(galleryFileName(5, "***")).toBe("05-photo.jpg");
  });
});

describe("sceneLabel", () => {
  it("returns the Scene Preset name for a known preset", () => {
    expect(sceneLabel("marble_wood_hero", 2)).toBe("Marble & wood hero");
    expect(sceneLabel("hand_held_lifestyle", 1)).toBe("Hand-held lifestyle");
  });

  it("returns main photo or photo for drop-backs", () => {
    expect(sceneLabel("external_i2i_upload", 1)).toBe("main photo");
    expect(sceneLabel("external_i2i_upload", 3)).toBe("photo");
  });

  it("returns main photo or photo for unknown or missing keys", () => {
    expect(sceneLabel("studio_marble", 1)).toBe("main photo");
    expect(sceneLabel(null, 2)).toBe("photo");
  });
});

describe("planMissingGalleryPositions", () => {
  it("numbers approved rows without a position after the current max, by created_at then id", async () => {
    const { planMissingGalleryPositions } = await import("@/lib/domain/photo-order");
    const plan = planMissingGalleryPositions([
      { id: "a", approved: true, position: 1, created_at: "2026-01-01T00:00:00Z" },
      { id: "c", approved: true, position: null, created_at: "2026-01-03T00:00:00Z" },
      { id: "b", approved: true, position: null, created_at: "2026-01-02T00:00:00Z" },
      { id: "x", approved: false, position: null, created_at: "2026-01-01T00:00:00Z" },
      { id: "d", approved: true, position: 4, created_at: "2026-01-01T00:00:00Z" },
    ]);
    expect(plan).toEqual([
      { id: "b", position: 5 },
      { id: "c", position: 6 },
    ]);
  });

  it("gives the same plan whichever order the rows arrive in, so concurrent uploads agree", async () => {
    const { planMissingGalleryPositions } = await import("@/lib/domain/photo-order");
    const rows = [
      { id: "p", approved: true, position: null, created_at: "2026-01-01T00:00:00Z" },
      { id: "q", approved: true, position: null, created_at: "2026-01-01T00:00:00Z" },
    ];
    expect(planMissingGalleryPositions(rows)).toEqual(planMissingGalleryPositions([...rows].reverse()));
    expect(planMissingGalleryPositions(rows)).toEqual([
      { id: "p", position: 1 },
      { id: "q", position: 2 },
    ]);
  });

  it("returns nothing when every approved row has a position", async () => {
    const { planMissingGalleryPositions } = await import("@/lib/domain/photo-order");
    expect(planMissingGalleryPositions([{ id: "a", approved: true, position: 1 }])).toEqual([]);
  });
});

import { describe, it, expect } from "vitest";
import { ALT_TEXT_MAX, defaultAltText, resolveAltText } from "@/lib/domain/alt-text";

describe("defaultAltText", () => {
  it("joins the listing title and the Scene Preset name", () => {
    expect(
      defaultAltText({ listingTitle: "Brass Desk Lamp", presetKey: "desk_flat_lay", position: 2 })
    ).toBe("Brass Desk Lamp – Desk flat-lay");
  });

  it("uses main photo for a drop-back at position 1", () => {
    expect(
      defaultAltText({ listingTitle: "Brass Desk Lamp", presetKey: "external_i2i_upload", position: 1 })
    ).toBe("Brass Desk Lamp – main photo");
  });

  it("uses photo N for a drop-back after position 1", () => {
    expect(
      defaultAltText({ listingTitle: "Brass Desk Lamp", presetKey: "external_i2i_upload", position: 3 })
    ).toBe("Brass Desk Lamp – photo 3");
  });

  it("collapses whitespace in the title", () => {
    expect(
      defaultAltText({ listingTitle: "  Brass   Desk\nLamp ", presetKey: null, position: 1 })
    ).toBe("Brass Desk Lamp – main photo");
  });

  it("stays within 250 characters and cuts on a word boundary", () => {
    const word = "lantern";
    const longTitle = Array.from({ length: 40 }, (_, i) => `${word}${i}`).join(" ");
    expect(longTitle.length).toBeGreaterThan(250);
    const out = defaultAltText({ listingTitle: longTitle, presetKey: "desk_flat_lay", position: 2 });
    expect(out.length).toBeLessThanOrEqual(ALT_TEXT_MAX);
    // Every word in the output is a whole word from the source.
    const sourceWords = new Set([...longTitle.split(" "), "–", "Desk", "flat-lay"]);
    for (const w of out.split(" ")) expect(sourceWords.has(w)).toBe(true);
    expect(out.endsWith("–")).toBe(false);
    expect(out.endsWith("-")).toBe(false);
  });

  it("keeps a 140-character title whole", () => {
    const title = "Handmade ".repeat(15).trim().slice(0, 140);
    const out = defaultAltText({ listingTitle: title, presetKey: "marble_wood_hero", position: 1 });
    expect(out.length).toBeLessThanOrEqual(ALT_TEXT_MAX);
    expect(out.endsWith("Marble & wood hero")).toBe(true);
  });

  it("gives just the label for an empty title", () => {
    expect(defaultAltText({ listingTitle: "", presetKey: "external_i2i_upload", position: 2 })).toBe(
      "photo 2"
    );
    expect(defaultAltText({ listingTitle: "   ", presetKey: "desk_flat_lay", position: 1 })).toBe(
      "Desk flat-lay"
    );
  });
});

describe("resolveAltText", () => {
  const ctx = { listingTitle: "Brass Desk Lamp", presetKey: "external_i2i_upload", position: 1 };

  it("uses the template default for null", () => {
    expect(resolveAltText(null, ctx)).toBe("Brass Desk Lamp – main photo");
    expect(resolveAltText(undefined, ctx)).toBe("Brass Desk Lamp – main photo");
  });

  it("keeps an explicit blank so Etsy writes its own", () => {
    expect(resolveAltText("", ctx)).toBe("");
  });

  it("trims stored text", () => {
    expect(resolveAltText("  x ", ctx)).toBe("x");
  });

  it("exposes Etsy's alt text limit", () => {
    expect(ALT_TEXT_MAX).toBe(250);
  });
});

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { cloneSceneSlots, type SceneSlotConfig } from "@/lib/scene-blueprint";

describe("cloneSceneSlots", () => {
  it("creates independent shallow copies preserving template refs and flags", () => {
    const source: SceneSlotConfig[] = [
      {
        id: "scene-1",
        label: "Hero",
        mode: "auto",
        prompt: "",
        enabled: true,
      },
      {
        id: "scene-2",
        label: "Scale",
        mode: "custom",
        prompt: "Draw exact dimensions",
        enabled: false,
        templateImageKey: "workspaces/ws-1/shop-profiles/s-1/slot-templates/scale.jpg",
        templateImageName: "scale.jpg",
      },
    ];

    const cloned = cloneSceneSlots(source);
    expect(cloned).toEqual(source);
    expect(cloned).not.toBe(source);
    expect(cloned[1]).not.toBe(source[1]);

    cloned[1].enabled = true;
    expect(source[1].enabled).toBe(false);
  });
});

describe("ShopProfileForm copy scene slots picker", () => {
  it("wires Copy from shop... select with cloneSceneSlots and accessible label", () => {
    const formSource = fs.readFileSync(
      path.resolve("src/app/(app)/shop-profiles/shop-profile-form.tsx"),
      "utf8"
    );
    const pageSource = fs.readFileSync(
      path.resolve("src/app/(app)/shop-profiles/page.tsx"),
      "utf8"
    );

    expect(pageSource).toContain("otherShops=");
    expect(formSource).toContain('aria-label="Copy scene slots from another shop"');
    expect(formSource).toContain("Copy from shop…");
    expect(formSource).toContain("cloneSceneSlots");
  });
});

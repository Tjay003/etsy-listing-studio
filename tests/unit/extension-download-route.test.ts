import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { GET } from "@/app/api/extension/download/route";
import { parseExtensionPong } from "@/hooks/use-extension-status";

describe("GET /api/extension/download", () => {
  it("packages extension/ into a valid zip with manifest.json at the root", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");

    const disposition = response.headers.get("content-disposition") ?? "";
    expect(disposition).toMatch(
      /attachment; filename="etsy-listing-studio-extension-v[\w.-]+\.zip"/
    );

    const buffer = await response.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const fileNames = Object.keys(zip.files);

    expect(fileNames).toContain("manifest.json");
    expect(fileNames).toContain("background.js");
    expect(fileNames).toContain("content.js");
    expect(fileNames).toContain("studio-bridge.js");
    expect(fileNames).toContain("popup.html");
    expect(fileNames).toContain("popup.js");
    expect(fileNames).toContain("popup.css");
    expect(fileNames).toContain("icons/icon16.png");
    expect(fileNames).toContain("icons/icon48.png");
    expect(fileNames).toContain("icons/icon128.png");

    const manifestText = await zip.file("manifest.json")!.async("string");
    const manifest = JSON.parse(manifestText) as {
      manifest_version: number;
      version: string;
    };
    expect(manifest.manifest_version).toBe(3);
    expect(response.headers.get("x-extension-version")).toBe(manifest.version);
  });
});

describe("parseExtensionPong", () => {
  it("extracts version from ETSY_EXTENSION_PONG messages", () => {
    expect(
      parseExtensionPong({ type: "ETSY_EXTENSION_PONG", version: "2.0.0" })
    ).toEqual({
      connected: true,
      version: "2.0.0",
    });

    expect(parseExtensionPong({ type: "ETSY_EXTENSION_PONG" })).toEqual({
      connected: true,
      version: null,
    });
  });

  it("ignores unrelated messages or non-object payloads", () => {
    expect(parseExtensionPong(null)).toBeNull();
    expect(parseExtensionPong("ETSY_EXTENSION_PONG")).toBeNull();
    expect(parseExtensionPong({ type: "STUDIO_QUEUE_STATE" })).toBeNull();
  });
});

import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import {
  buildListingExportZip,
  buildListingSheet,
  hyperlinkFormula,
  listingExportToast,
  type ListingExportRow,
} from "../../src/lib/export/listing-export";
import { writeListingXlsx } from "../../src/lib/export/xlsx-writer";
import { createBaseJpeg, injectJpegSegment } from "../helpers/synthetic-images";

const exifPayload = Buffer.from("Exif\x00\x00MM\x00*\x00\x00\x00\x08", "latin1");

function photo(n: number, fileName: string, altText: string, folder = "") {
  return {
    variantId: `v${folder}${n}`,
    position: n,
    fileName,
    storagePath: `/api/storage/ws/${folder || "p"}/scene-${n}.jpg`,
    altText,
  };
}

function row(overrides: Partial<ListingExportRow> = {}): ListingExportRow {
  return {
    productId: "p1",
    itemNumber: 7,
    folderName: "007-brass-lamp",
    title: "Brass desk lamp",
    description: "A warm brass lamp.",
    tags: ["brass lamp", "desk light"],
    price: "18.50",
    category: "Home & Living",
    copyApproved: true,
    shopName: "Lamp Shop",
    photos: [
      photo(1, "01-main.jpg", "Brass lamp on oak desk"),
      photo(2, "02-photo.jpg", "Brass desk lamp – photo 2"),
      photo(3, "03-photo.jpg", ""),
    ],
    ...overrides,
  };
}

async function jpegFetcher(failing: string[] = [], tainted: string[] = []) {
  const clean = new Uint8Array(await createBaseJpeg(8, 8));
  const dirty = new Uint8Array(injectJpegSegment(await createBaseJpeg(8, 8), 0xe1, exifPayload));
  const calls: string[] = [];
  const fetchBytes = async (path: string) => {
    calls.push(path);
    if (failing.includes(path)) throw new Error("HTTP 404");
    return tainted.includes(path) ? dirty : clean;
  };
  return { fetchBytes, calls };
}

async function unzip(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
  return { zip, names };
}

async function sheetXml(zip: JSZip) {
  const xlsx = await JSZip.loadAsync(await zip.file("listing.xlsx")!.async("uint8array"));
  const sheet = await xlsx.file("xl/worksheets/sheet1.xml")!.async("string");
  const shared = (await xlsx.file("xl/sharedStrings.xml")?.async("string")) ?? "";
  return { sheet, shared };
}

describe("hyperlinkFormula", () => {
  it("doubles quotes inside the formula", () => {
    expect(hyperlinkFormula('images/a"b.jpg', 'say "hi"')).toBe('=HYPERLINK("images/a""b.jpg","say ""hi""")');
  });
});

describe("buildListingSheet", () => {
  it("writes the header, photo links and folder link in single mode", () => {
    const matrix = buildListingSheet([row()], "single");
    expect(matrix[0]).toEqual([
      "Item",
      "Etsy Title",
      "Description",
      "Tags",
      "Price",
      "Category",
      "Photos folder",
      "Photo 1 (main)",
      "Alt text 1",
      "Photo 2",
      "Alt text 2",
      "Photo 3",
      "Alt text 3",
    ]);
    const data = matrix[1];
    expect(data.slice(0, 6)).toEqual([
      "#007",
      "Brass desk lamp",
      "A warm brass lamp.",
      "brass lamp, desk light",
      "18.50",
      "Home & Living",
    ]);
    expect(data[6]).toEqual({ formula: '=HYPERLINK("images/","Open images folder")' });
    expect(data[7]).toEqual({ formula: '=HYPERLINK("images/01-main.jpg","01-main.jpg")' });
    expect(data[8]).toBe("Brass lamp on oak desk");
    expect(data[12]).toBe("");
  });

  it("leaves the price empty when none is stored", () => {
    const matrix = buildListingSheet([row({ price: "" })], "single");
    expect(matrix[1][4]).toBe("");
  });

  it("points batch links inside each product's folder and sizes photo columns to the largest product", () => {
    const a = row({ productId: "a", itemNumber: 1, folderName: "001-a", photos: [photo(1, "01-main.jpg", "x", "a")] });
    const b = row({
      productId: "b",
      itemNumber: 2,
      folderName: "002-b",
      photos: [photo(1, "01-main.jpg", "y", "b"), photo(2, "02-photo.jpg", "z", "b")],
    });
    const matrix = buildListingSheet([b, a], "batch");
    expect(matrix).toHaveLength(3);
    expect(matrix[0]).toHaveLength(7 + 4);
    expect(matrix[1][0]).toBe("#001");
    expect(matrix[1][6]).toEqual({ formula: '=HYPERLINK("images/001-a/","Open images folder")' });
    expect(matrix[2][6]).toEqual({ formula: '=HYPERLINK("images/002-b/","Open images folder")' });
    expect(matrix[2][9]).toEqual({ formula: '=HYPERLINK("images/002-b/02-photo.jpg","02-photo.jpg")' });
    expect(matrix[1][9] ?? null).toBeNull();
  });

  it("rejects more than 50 rows", () => {
    const rows = Array.from({ length: 51 }, (_, i) => row({ productId: `p${i}`, folderName: `f${i}` }));
    expect(() => buildListingSheet(rows, "batch")).toThrow(/50/);
  });
});

describe("buildListingExportZip — single", () => {
  it("holds listing.xlsx and the photos in Gallery Order, with hyperlinks and alt text", async () => {
    const { fetchBytes, calls } = await jpegFetcher();
    const progress: string[] = [];
    const title = 'Brass "Edison" lamp';
    const result = await buildListingExportZip([row({ title })], {
      mode: "single",
      fetchBytes,
      writeXlsx: writeListingXlsx,
      onProgress: ({ done, total }) => progress.push(`${done}/${total}`),
    });

    expect(result.fileName).toBe("listing-007-brass-lamp.zip");
    expect(result.notes).toEqual([]);
    expect(calls.sort()).toEqual(row().photos.map((p) => p.storagePath).sort());
    expect(progress.at(-1)).toBe("3/3");

    const { zip, names } = await unzip(result.bytes);
    expect(names).toEqual(["images/01-main.jpg", "images/02-photo.jpg", "images/03-photo.jpg", "listing.xlsx"]);

    const { sheet, shared } = await sheetXml(zip);
    const all = sheet + shared;
    expect(all).toContain('HYPERLINK("images/01-main.jpg"');
    expect(all).toContain('HYPERLINK("images/","Open images folder")');
    expect(all).toContain("Brass lamp on oak desk");
    expect(all).toContain("Brass desk lamp – photo 2");
    expect(all).toMatch(/Brass (&quot;|")Edison(&quot;|") lamp/);
    expect(all).not.toContain("<f>=");
  });

  it("notes a photo that fails to download instead of dropping it silently", async () => {
    const failing = row().photos[1].storagePath;
    const { fetchBytes } = await jpegFetcher([failing]);
    const result = await buildListingExportZip([row()], { mode: "single", fetchBytes, writeXlsx: writeListingXlsx });

    expect(result.missingPhotos).toBe(1);
    const { zip, names } = await unzip(result.bytes);
    expect(names).toEqual(["export-notes.txt", "images/01-main.jpg", "images/03-photo.jpg", "listing.xlsx"]);
    const notes = await zip.file("export-notes.txt")!.async("string");
    expect(notes).toContain("02-photo.jpg");
    expect(notes).toMatch(/could not be downloaded/);
  });

  it("leaves out a JPEG that carries Exif and notes it", async () => {
    const tainted = row().photos[0].storagePath;
    const { fetchBytes } = await jpegFetcher([], [tainted]);
    const result = await buildListingExportZip([row()], { mode: "single", fetchBytes, writeXlsx: writeListingXlsx });

    const { zip, names } = await unzip(result.bytes);
    expect(names).not.toContain("images/01-main.jpg");
    const notes = await zip.file("export-notes.txt")!.async("string");
    expect(notes).toContain("01-main.jpg");
    expect(notes).toContain("Exif");
    expect(result.missingPhotos).toBe(1);
  });

  it("exports all 21 photos and notes the Etsy limit", async () => {
    const photos = Array.from({ length: 21 }, (_, i) =>
      photo(i + 1, i === 0 ? "01-main.jpg" : `${String(i + 1).padStart(2, "0")}-photo.jpg`, "")
    );
    const { fetchBytes } = await jpegFetcher();
    const result = await buildListingExportZip([row({ photos })], { mode: "single", fetchBytes, writeXlsx: writeListingXlsx });
    const { zip, names } = await unzip(result.bytes);
    expect(names.filter((n) => n.startsWith("images/"))).toHaveLength(21);
    expect(await zip.file("export-notes.txt")!.async("string")).toMatch(/21 photos/);
  });

  it("notes copy that is not approved and a product with no photos", async () => {
    const { fetchBytes } = await jpegFetcher();
    const result = await buildListingExportZip([row({ copyApproved: false, photos: [] })], {
      mode: "single",
      fetchBytes,
      writeXlsx: writeListingXlsx,
    });
    const { zip, names } = await unzip(result.bytes);
    expect(names).toEqual(["export-notes.txt", "listing.xlsx"]);
    const notes = await zip.file("export-notes.txt")!.async("string");
    expect(notes).toMatch(/not approved/);
    expect(notes).toMatch(/no approved photos/);
  });
});

describe("buildListingExportZip — batch", () => {
  const a = row({
    productId: "a",
    itemNumber: 1,
    folderName: "001-a",
    title: "Alpha",
    photos: [photo(1, "01-main.jpg", "a1", "a"), photo(2, "02-photo.jpg", "a2", "a")],
  });
  const b = row({
    productId: "b",
    itemNumber: 2,
    folderName: "002-b",
    title: "Beta",
    photos: [photo(1, "01-main.jpg", "b1", "b"), photo(2, "02-photo.jpg", "b2", "b")],
  });

  it("puts each product's photos in its own folder with one sheet row per product", async () => {
    const { fetchBytes } = await jpegFetcher();
    const result = await buildListingExportZip([b, a], {
      mode: "batch",
      fetchBytes,
      writeXlsx: writeListingXlsx,
      now: new Date("2026-12-14T10:00:00Z"),
    });
    expect(result.fileName).toBe("listings-lamp-shop-2026-12-14.zip");

    const { zip, names } = await unzip(result.bytes);
    expect(names).toEqual([
      "images/001-a/01-main.jpg",
      "images/001-a/02-photo.jpg",
      "images/002-b/01-main.jpg",
      "images/002-b/02-photo.jpg",
      "listing.xlsx",
    ]);
    const { sheet, shared } = await sheetXml(zip);
    expect((sheet.match(/<row /g) ?? []).length).toBe(3);
    expect(sheet).toContain('HYPERLINK("images/001-a/","Open images folder")');
    expect(sheet).toContain('HYPERLINK("images/002-b/","Open images folder")');
    expect(sheet).toContain('HYPERLINK("images/002-b/02-photo.jpg"');
    expect(shared.indexOf("Alpha")).toBeLessThan(shared.indexOf("Beta"));
  });

  it("throws above 50 rows", async () => {
    const { fetchBytes } = await jpegFetcher();
    const rows = Array.from({ length: 51 }, (_, i) => row({ productId: `p${i}`, folderName: `f${i}`, photos: [] }));
    await expect(
      buildListingExportZip(rows, { mode: "batch", fetchBytes, writeXlsx: writeListingXlsx })
    ).rejects.toThrow(/50/);
  });
});

describe("module boundaries", () => {
  it("listing-export and xlsx-writer import no server-only code", async () => {
    const fs = await import("node:fs");
    for (const file of ["src/lib/export/listing-export.ts", "src/lib/export/xlsx-writer.ts"]) {
      const source = fs.readFileSync(file, "utf8");
      expect(source).not.toMatch(/from\s+["'](sharp|server-only|node:[^"']+)["']/);
      expect(source).not.toMatch(/@\/services\//);
    }
  });
});

describe("listingExportToast", () => {
  const base = { bytes: new Uint8Array(), fileName: "listing-007-x.zip", notes: [], productCount: 1, photoCount: 3, missingPhotos: 0 };

  it("is ok with no notes", () => {
    expect(listingExportToast(base, "single")).toEqual({ tone: "ok", title: "Exported listing-007-x.zip", detail: "1 listing · 3 photos" });
  });

  it("says how many photos are missing", () => {
    expect(listingExportToast({ ...base, notes: ["x"], missingPhotos: 1 }, "single").title).toBe("Exported with 1 photo missing");
    const batch = listingExportToast({ ...base, productCount: 8, notes: ["x", "y"], missingPhotos: 2 }, "batch");
    expect(batch).toMatchObject({ tone: "info", title: "Exported 8 listings · 2 photos missing" });
  });

  it("points to export-notes.txt when there are notes but nothing is missing", () => {
    const t = listingExportToast({ ...base, notes: ["copy not approved"] }, "single");
    expect(t.tone).toBe("info");
    expect(t.detail).toContain("export-notes.txt");
  });

  it("is ok for a clean batch", () => {
    expect(listingExportToast({ ...base, productCount: 3 }, "batch")).toMatchObject({ tone: "ok", title: "Exported 3 listings" });
  });
});

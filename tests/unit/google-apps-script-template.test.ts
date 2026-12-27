import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  GOOGLE_APPS_SCRIPT_TEMPLATE,
  SCHEMA_COLUMNS,
  STATUS_OPTIONS,
} from "@/lib/export/google-apps-script-template";
import { createAppsScriptSandbox, FakeSheet } from "../helpers/apps-script-sandbox";

const V3_TEMPLATE = fs.readFileSync(path.resolve("tests/fixtures/apps-script-v3.gs.txt"), "utf8");

const V3_HEADERS = [
  "ID",
  "Title",
  "Link",
  "Edited Photo Ready?",
  "Status",
  "Category",
  "Etsy Title",
  "Description",
  "Tags",
  "Aliexpress Price",
  "Quotation Price",
  "Folder Name",
  "Last Synced",
];
const V4_HEADERS = [...V3_HEADERS, "Photos (Drive)", "Alt Texts", "Sell Price"];

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

const photo = (variant_id: string, position: number, file_name: string) => ({
  position,
  file_name,
  variant_id,
  url: `https://app.test/api/storage/${variant_id}.jpg?exp=1&sig=x`,
});

const v3Item = {
  id: "#007",
  title: "Supplier case",
  source_url: "https://example.com/7",
  edited_photos_ready: true,
  status: "Approved",
  category: "Cases",
  etsyTitle: "Marble case",
  description: "Nice",
  tags: "a, b",
  supplier_price: "3.00",
  quotation_price: "20.00",
  folder_name: "marble-case",
  exported_at: "2026-12-14T00:00:00.000Z",
  shop_name: "Cozy",
  sheet_name: "Cozy",
};
const v4Item = {
  ...v3Item,
  payload_version: 4,
  photo_folder: "007-marble-case",
  alt_texts: "01: Marble case\n02: ",
  listing_price: "49.99",
  listingPrice: "49.99",
  photos: [photo(A, 1, "01-main.jpg"), photo(B, 2, "02-desk-flat-lay.jpg")],
};
const { photos: _photos, ...unsignedItem } = v4Item;

const ROOT = "Etsy Listing Studio Photos";
const productFolder = (box: ReturnType<typeof createAppsScriptSandbox>) =>
  box.driveRoot.child(ROOT).child("Cozy").child("007-marble-case");

function v3Sheet() {
  const box = createAppsScriptSandbox(V3_TEMPLATE);
  box.post({ items: [v3Item, { ...v3Item, id: "#003" }] });
  return box.sheet("Cozy");
}

describe("Google Apps Script v4 template (Seam A)", () => {
  it("exports the 16-column schema: the 13 v3 columns, Drive, alt texts, and Sell Price", () => {
    expect(SCHEMA_COLUMNS.map((col) => col.header)).toEqual(V4_HEADERS);
  });

  it("keeps the script's own column list in step with the TS one", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    expect(JSON.parse(box.run("JSON.stringify(SCHEMA_COLUMNS)"))).toEqual(SCHEMA_COLUMNS);
  });

  it("exports canonical status options for native dropdown validation", () => {
    expect(STATUS_OPTIONS).toEqual(["Draft", "Approved", "Published", "Archived", "Rejected"]);
  });

  it("doGet reports version 4", () => {
    expect(createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE).get()).toMatchObject({ status: "online", version: 4 });
  });

  it("authorizeDrive touches Drive and UrlFetch so Google asks for both", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    box.run("authorizeDrive()");
    expect(box.calls).toEqual({ drive: 1, urlFetch: 1 });
  });

  it("fills an empty sheet with 16 columns and saves the photos to Drive", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    const res = box.post({ items: [v4Item] });

    expect(res.success).toBe(true);
    expect(res.details[0].drive).toEqual({ saved: 2, renamed: 0, trashed: 0, failed: 0 });
    const folder = productFolder(box);
    expect(folder.liveNames()).toEqual(["01-main.jpg", "02-desk-flat-lay.jpg"]);
    const [headers, row] = box.sheet("Cozy").rows;
    expect(headers).toEqual(V4_HEADERS);
    expect(row).toHaveLength(16);
    expect(row[13]).toBe(`=HYPERLINK("${folder.getUrl()}","Open photos")`);
    expect(row[14]).toBe("01: Marble case\n02: ");
    expect(row[15]).toBe("49.99");
    expect(box.sheet("Cozy").wrapped.has(15)).toBe(true);
    expect(box.sheet("Cozy").widths[15]).toBe(320);
    expect(box.sheet("Cozy").widths[16]).toBe(110);
  });

  it("links each row to its own folder when rows arrive out of order", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    box.post({ items: [v4Item, { ...v4Item, id: "#003", photo_folder: "003-cup" }] });
    const rows = box.sheet("Cozy").rows;
    const shop = box.driveRoot.child(ROOT).child("Cozy");
    expect(rows.slice(1).map((r) => r[0])).toEqual(["#003", "#007"]);
    expect(rows[1][13]).toContain(shop.child("003-cup").getUrl());
    expect(rows[2][13]).toContain(shop.child("007-marble-case").getUrl());
  });

  it("re-sync renames moved photos without fetching, trashes removed ones and fetches new ones", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    box.post({ items: [v4Item] });

    box.fetched.length = 0;
    const reordered = box.post({
      items: [{ ...v4Item, photos: [photo(B, 1, "01-main.jpg"), photo(A, 2, "02-photo.jpg")] }],
    });
    expect(box.fetched).toEqual([]);
    expect(reordered.details[0].drive).toEqual({ saved: 0, renamed: 2, trashed: 0, failed: 0 });
    const files = productFolder(box).files;
    expect(files.map((f) => [f.description, f.name])).toEqual([
      [A, "02-photo.jpg"],
      [B, "01-main.jpg"],
    ]);

    const swapped = box.post({
      items: [{ ...v4Item, photos: [photo(B, 1, "01-main.jpg"), photo(C, 2, "02-photo.jpg")] }],
    });
    expect(swapped.details[0].drive).toEqual({ saved: 1, renamed: 0, trashed: 1, failed: 0 });
    expect(box.fetched).toEqual([photo(C, 2, "").url]);
    expect(files.find((f) => f.description === A)?.trashed).toBe(true);
    expect(box.driveRoot.folders).toHaveLength(1);
  });

  it("never trashes a file the Operator put in the folder", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    box.post({ items: [v4Item] });
    const folder = productFolder(box);
    folder.createFile({ getName: () => "my-notes.txt" });
    box.post({ items: [{ ...v4Item, photos: [] }] });
    expect(folder.liveNames()).toEqual(["my-notes.txt"]);
  });

  it("makes no folder for a product that has no photos", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    box.post({ items: [{ ...v4Item, photos: [] }] });
    expect(box.driveRoot.child(ROOT).child("Cozy").folders).toEqual([]);
    expect(box.sheet("Cozy").rows[1][13] ?? "").toBe("");
  });

  it("starts a new root folder when the cached one was trashed", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    box.post({ items: [v4Item] });
    box.driveRoot.child(ROOT).trashed = true;
    expect(box.post({ items: [v4Item] }).details[0].drive.saved).toBe(2);
    expect(productFolder(box).liveNames()).toHaveLength(2);
  });

  it.each([
    ["an HTTP error", { code: 404 }],
    ["a web page instead of an image", { code: 200, contentType: "text/html" }],
  ])("a photo answered with %s still writes the row and counts as failed", (_label, bad) => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE, {
      reply: (url) => (url.includes(B) ? bad : { code: 200 }),
    });
    const res = box.post({ items: [v4Item] });
    expect(res.details[0].drive).toEqual({ saved: 1, renamed: 0, trashed: 0, failed: 1 });
    expect(productFolder(box).liveNames()).toEqual(["01-main.jpg"]);
    expect(box.sheet("Cozy").rows[1][0]).toBe("#007");
  });

  it("keeps the row and the old link when Drive is not authorized", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    box.post({ items: [v4Item] });
    const link = box.sheet("Cozy").rows[1][13];
    box.state.driveDenied = true;
    const res = box.post({ items: [{ ...v4Item, quotation_price: "25.00" }] });
    expect(res.success).toBe(true);
    expect(res.details[0].drive.failed).toBe(2);
    expect(box.sheet("Cozy").rows[1][10]).toBe("25.00");
    expect(box.sheet("Cozy").rows[1][13]).toBe(link);
  });

  it("an item without photos makes no Drive or fetch call and keeps the old link", () => {
    const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE);
    box.post({ items: [v4Item] });
    const link = box.sheet("Cozy").rows[1][13];
    const before = { ...box.calls };
    box.post({ items: [{ ...unsignedItem, alt_texts: "01: New" }] });
    expect(box.calls).toEqual(before);
    expect(box.sheet("Cozy").rows[1][13]).toBe(link);
    expect(box.sheet("Cozy").rows[1][14]).toBe("01: New");
  });

  describe("header upgrade", () => {
    it("adds columns 14 and 15 to a v3 sheet and changes no other cell", () => {
      const sheet = v3Sheet();
      const before = sheet.rows.map((r) => [...r]);
      const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE, { sheets: [sheet] });
      box.post({ items: [v4Item] });
      expect(sheet.rows[0]).toEqual(V4_HEADERS);
      expect(sheet.rows.map((r) => r.slice(0, 13))).toEqual(before);
      expect(sheet.rows[1]).toHaveLength(13);
    });

    it("adds Alt Texts and Sell Price to a 14-column sheet", () => {
      const sheet = new FakeSheet("Cozy", [V4_HEADERS.slice(0, 14)]);
      createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE, { sheets: [sheet] }).post({ items: [v4Item] });
      expect(sheet.rows[0]).toEqual(V4_HEADERS);
    });

    it("goes to the right of a column the Operator added, and leaves that column alone", () => {
      const sheet = v3Sheet();
      sheet.rows[0][13] = "Notes";
      sheet.rows[2][13] = "ask about color";
      const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE, { sheets: [sheet] });
      box.post({ items: [v4Item] });
      box.post({ items: [v4Item] });
      expect(sheet.rows[0]).toEqual([...V3_HEADERS, "Notes", "Photos (Drive)", "Alt Texts", "Sell Price"]);
      expect(sheet.rows[2][13]).toBe("ask about color");
      expect(sheet.rows[2][14]).toContain("=HYPERLINK(");
      expect(sheet.rows[2][15]).toBe(v4Item.alt_texts);
      expect(sheet.rows[2][16]).toBe("49.99");
    });

    it("adds sheet columns when the Operator deleted the empty ones", () => {
      const sheet = v3Sheet();
      sheet.maxColumns = 13;
      const box = createAppsScriptSandbox(GOOGLE_APPS_SCRIPT_TEMPLATE, { sheets: [sheet] });
      expect(box.post({ items: [v4Item] }).success).toBe(true);
      expect(sheet.rows[0]).toEqual(V4_HEADERS);
    });
  });

  it("backward compatibility: the frozen v3 script writes the same 13 cells from a v4 payload", () => {
    const run = (item: unknown) => {
      const box = createAppsScriptSandbox(V3_TEMPLATE);
      const res = box.post({ items: [item] });
      expect(res.success).toBe(true);
      expect(box.calls).toEqual({ drive: 0, urlFetch: 0 });
      return box.sheet("Cozy").rows;
    };
    const rows = run(v4Item);
    expect(rows).toEqual(run(v3Item));
    expect(rows[0]).toEqual(V3_HEADERS);
    expect(rows[1]).toHaveLength(13);

    const camelOnlyRows = run({
      ...v3Item,
      listingPrice: "59.99",
    });
    expect(camelOnlyRows).toEqual(run(v3Item));
  });
});

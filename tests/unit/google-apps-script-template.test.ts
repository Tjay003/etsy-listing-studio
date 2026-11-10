import { describe, it, expect } from "vitest";
import {
  GOOGLE_APPS_SCRIPT_TEMPLATE,
  SCHEMA_COLUMNS,
  STATUS_OPTIONS,
} from "@/lib/export/google-apps-script-template";

describe("Google Apps Script v3 Template (Seam A)", () => {
  it("exports exact 13-column schema in canonical order", () => {
    expect(SCHEMA_COLUMNS).toHaveLength(13);
    expect(SCHEMA_COLUMNS.map((col) => col.header)).toEqual([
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
    ]);
  });

  it("exports canonical status options for native dropdown validation", () => {
    expect(STATUS_OPTIONS).toEqual([
      "Draft",
      "Approved",
      "Published",
      "Archived",
      "Rejected",
    ]);
  });

  it("contains complete Google Apps Script v3 webhook code with essential handlers and logic", () => {
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("function doPost(e)");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("function doGet(e)");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("function processListingSync");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("function syncSingleItem");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("function getOrCreateSheetForShop");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("function ensureHeaderRow");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("function applyColumnFormatting");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("function sortSheetByItemNumber");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("insertCheckboxes()");
    expect(GOOGLE_APPS_SCRIPT_TEMPLATE).toContain("requireValueInList(STATUS_OPTIONS");
  });
});

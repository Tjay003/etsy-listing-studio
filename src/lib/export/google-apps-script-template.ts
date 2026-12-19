export interface SchemaColumn {
  key: string;
  header: string;
}

export const SCHEMA_COLUMNS: SchemaColumn[] = [
  { key: "id", header: "ID" },
  { key: "title", header: "Title" },
  { key: "link", header: "Link" },
  { key: "edited_photo_ready", header: "Edited Photo Ready?" },
  { key: "status", header: "Status" },
  { key: "category", header: "Category" },
  { key: "etsy_title", header: "Etsy Title" },
  { key: "description", header: "Description" },
  { key: "tags", header: "Tags" },
  { key: "aliexpress_price", header: "Aliexpress Price" },
  { key: "quotation_price", header: "Quotation Price" },
  { key: "folder_name", header: "Folder Name" },
  { key: "last_synced", header: "Last Synced" },
  { key: "drive_folder", header: "Photos (Drive)" },
  { key: "alt_texts", header: "Alt Texts" },
  { key: "listing_price", header: "Sell Price" },
];

export const STATUS_OPTIONS = [
  "Draft",
  "Approved",
  "Published",
  "Archived",
  "Rejected",
] as const;

export type ListingStatusOption = (typeof STATUS_OPTIONS)[number];

/**
 * Google Apps Script v4 template: the interactive table (checkboxes, status dropdown, exact column order) plus
 * photos saved to Google Drive. Columns 1-13 are the v3 layout and must not move: Operators update at their own
 * pace, and a v3 script (frozen in `tests/fixtures/apps-script-v3.gs.txt`) must keep working with today's payload.
 */
export const GOOGLE_APPS_SCRIPT_TEMPLATE = `/**
 * ==============================================================================
 * Etsy Listing Studio — Google Sheets Webhook Script (v4 — Interactive Table + Drive Photos)
 * ==============================================================================
 * 
 * COLUMN ORDER:
 * 1. ID
 * 2. Title (Supplier Scraped Title)
 * 3. Link (Supplier / Source URL)
 * 4. Edited Photo Ready? (Interactive Checkbox Tickbox)
 * 5. Status (Interactive Dropdown: Draft, Approved, Published, Archived, Rejected)
 * 6. Category (Etsy Taxonomy Category)
 * 7. Etsy Title (Generated SEO Title)
 * 8. Description (Story & Specifications)
 * 9. Tags (13 SEO Tags)
 * 10. Aliexpress Price (Supplier Price)
 * 11. Quotation Price (Selling Price)
 * 12. Folder Name (Local Product Folder / Slug)
 * 13. Last Synced (Sync Timestamp)
 * 14. Photos (Drive) (Link to the product's Google Drive photo folder)
 * 15. Alt Texts (One line per photo, numbered like the photo files)
 * 16. Sell Price (Effective Etsy Sell Price)
 * 
 * FIRST TIME OR UPDATING FROM v3: pick "authorizeDrive" in the function list above,
 * click Run and allow access, so this script can save photos to your Google Drive.
 * 
 * FEATURES:
 * - Interactive Tickboxes: Column 4 has native clickable checkboxes.
 * - Interactive Status Dropdown: Column 5 has native dropdown selection.
 * - Multi-Shop Tab Routing: Automatically routes listings to the sheet tab matching
 *   your Shop Name (or folder name if no shop name is set).
 * - Auto Tab Creation: If the shop's tab doesn't exist yet, it automatically creates,
 *   formats, and styles a new tab for that shop.
 * - In-Place Row Updating (Upsert): Re-syncing an existing item updates its row in place
 *   without duplicating rows.
 * - In-Order Insertion: Inserting missing numbers (e.g. 6 when 7 exists) places them
 *   in exact numerical order (above 7).
 * - Photos in Google Drive: Saves each product's photos, in gallery order, to
 *   "Etsy Listing Studio Photos / <shop> / <item>" and links the folder in the sheet.
 * - Safe Column Upgrade: Missing columns are added to the right. Yours never move.
 * - Automatic Sorting: Keeps all listings sorted 1, 2, 3, 4, 5... ascending per tab.
 * ==============================================================================
 */

// Run this once by hand (pick it in the function list, then click Run). Google then
// asks for permission to save photos to your Drive. It changes nothing.
function authorizeDrive() {
  DriveApp.getRootFolder();
  UrlFetchApp.getRequest("https://www.google.com");
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ success: false, error: "Server busy: " + err.toString() })
    ).setMimeType(ContentService.MimeType.JSON);
  }

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return ContentService.createTextOutput(
        JSON.stringify({ success: false, error: "Empty request body." })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    var payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return ContentService.createTextOutput(
        JSON.stringify({ success: false, error: "Invalid JSON: " + parseErr.message })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    var results = processListingSync(spreadsheet, payload);

    return ContentService.createTextOutput(
      JSON.stringify({
        success: true,
        message: "Successfully synchronized listing(s) to Google Sheets.",
        details: results
      })
    ).setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    return ContentService.createTextOutput(
      JSON.stringify({ success: false, error: error.toString() })
    ).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  return ContentService.createTextOutput(
    JSON.stringify({
      status: "online",
      version: 4,
      message: "Etsy Listing Studio Interactive Webhook is active and ready."
    })
  ).setMimeType(ContentService.MimeType.JSON);
}

var SCHEMA_COLUMNS = [
  { key: "id", header: "ID" },
  { key: "title", header: "Title" },
  { key: "link", header: "Link" },
  { key: "edited_photo_ready", header: "Edited Photo Ready?" },
  { key: "status", header: "Status" },
  { key: "category", header: "Category" },
  { key: "etsy_title", header: "Etsy Title" },
  { key: "description", header: "Description" },
  { key: "tags", header: "Tags" },
  { key: "aliexpress_price", header: "Aliexpress Price" },
  { key: "quotation_price", header: "Quotation Price" },
  { key: "folder_name", header: "Folder Name" },
  { key: "last_synced", header: "Last Synced" },
  { key: "drive_folder", header: "Photos (Drive)" },
  { key: "alt_texts", header: "Alt Texts" },
  { key: "listing_price", header: "Sell Price" }
];

// Columns 1-13 have fixed positions. The ones after them are found by their header.
var CORE_COLUMN_COUNT = 13;

var DRIVE_ROOT_NAME = "Etsy Listing Studio Photos";
var DRIVE_ROOT_PROPERTY = "drive_root_folder_id";

var STATUS_OPTIONS = ["Draft", "Approved", "Published", "Archived", "Rejected"];

function sanitizeTabName(raw) {
  var name = String(raw || "").trim();
  if (!name) name = "Listings";
  name = name.replace(/[\\\\/?*:\\[\\]]/g, "-").trim();
  if (name.length > 100) {
    name = name.substring(0, 100).trim();
  }
  return name || "Listings";
}

function getOrCreateSheetForShop(spreadsheet, item) {
  var rawName = item.sheet_name || item.target_sheet || item.shop_name || item.workspace_name || item.folder_name || "Listings";
  var tabName = sanitizeTabName(rawName);

  var sheet = spreadsheet.getSheetByName(tabName);
  if (sheet) {
    return sheet;
  }

  var allSheets = spreadsheet.getSheets();
  for (var i = 0; i < allSheets.length; i++) {
    if (allSheets[i].getName().trim().toLowerCase() === tabName.toLowerCase()) {
      return allSheets[i];
    }
  }

  if (allSheets.length === 1 && (allSheets[0].getName() === "Sheet1" || allSheets[0].getName() === "Sheet 1")) {
    var firstSheet = allSheets[0];
    if (firstSheet.getLastRow() <= 1 && firstSheet.getLastColumn() <= 1) {
      firstSheet.setName(tabName);
      return firstSheet;
    }
  }

  try {
    sheet = spreadsheet.insertSheet(tabName);
    return sheet;
  } catch (err) {
    return spreadsheet.getActiveSheet();
  }
}

function processListingSync(spreadsheet, payload) {
  var items = [];
  if (Array.isArray(payload)) {
    items = payload;
  } else if (payload.items && Array.isArray(payload.items)) {
    items = payload.items;
  } else {
    items = [payload];
  }

  var modifiedSheets = {};
  var results = [];

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    var sheet = getOrCreateSheetForShop(spreadsheet, item);
    ensureHeaderRow(sheet);
    var res = syncSingleItem(sheet, item);
    res.sheet_name = sheet.getName();
    // The row is already written, so a Drive problem can never lose it.
    if (Array.isArray(item.photos)) {
      res.drive = savePhotosAndLink(sheet, res.row, item);
    }
    results.push(res);
    modifiedSheets[sheet.getName()] = sheet;
  }

  for (var name in modifiedSheets) {
    if (modifiedSheets.hasOwnProperty(name)) {
      sortSheetByItemNumber(modifiedSheets[name]);
      applyColumnFormatting(modifiedSheets[name]);
    }
  }

  return results;
}

function ensureHeaderRow(sheet) {
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();

  if (lastRow === 0 || lastCol === 0) {
    var headers = SCHEMA_COLUMNS.map(function(col) { return col.header; });
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    
    var headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setFontWeight("bold");
    headerRange.setBackground("#1e293b");
    headerRange.setFontColor("#ffffff");
    sheet.setFrozenRows(1);

    sheet.setColumnWidth(1, 80);   // ID
    sheet.setColumnWidth(2, 220);  // Title
    sheet.setColumnWidth(3, 180);  // Link
    sheet.setColumnWidth(4, 150);  // Edited Photo Ready?
    sheet.setColumnWidth(5, 110);  // Status
    sheet.setColumnWidth(6, 140);  // Category
    sheet.setColumnWidth(7, 240);  // Etsy Title
    sheet.setColumnWidth(8, 280);  // Description
    sheet.setColumnWidth(9, 200);  // Tags
    sheet.setColumnWidth(10, 110); // Aliexpress Price
    sheet.setColumnWidth(11, 110); // Quotation Price
    sheet.setColumnWidth(12, 160); // Folder Name
    sheet.setColumnWidth(13, 150); // Last Synced
    sheet.setColumnWidth(14, 130); // Photos (Drive)
    sheet.setColumnWidth(15, 320); // Alt Texts
    sheet.setColumnWidth(16, 110); // Sell Price
    return;
  }

  // An older sheet: add only the headers it lacks, to the right of everything in it.
  var existing = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var nextCol = lastCol + 1;
  for (var i = 0; i < SCHEMA_COLUMNS.length; i++) {
    var isCore = i < CORE_COLUMN_COUNT;
    if (isCore ? i < lastCol : existing.indexOf(SCHEMA_COLUMNS[i].header) !== -1) continue;

    if (nextCol > sheet.getMaxColumns()) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), 1);
    }
    var cell = sheet.getRange(1, nextCol);
    cell.setValues([[SCHEMA_COLUMNS[i].header]]);
    cell.setFontWeight("bold");
    cell.setBackground("#1e293b");
    cell.setFontColor("#ffffff");
    if (!isCore) {
      sheet.setColumnWidth(
        nextCol,
        SCHEMA_COLUMNS[i].key === "alt_texts"
          ? 320
          : SCHEMA_COLUMNS[i].key === "listing_price"
            ? 110
            : 130
      );
    }
    nextCol++;
  }
}

// Position of a column after the first 13, by key.
function findColumn(sheet, key) {
  var header = SCHEMA_COLUMNS.filter(function(col) { return col.key === key; })[0].header;
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].indexOf(header) + 1;
}

function parseNumericItemNumber(val) {
  if (val === null || val === undefined || val === "") return 999999;
  if (typeof val === "number") return val;
  var str = String(val).trim();
  var match = str.match(/(\\d+)/);
  if (match) {
    var parsed = parseInt(match[1], 10);
    if (!isNaN(parsed)) return parsed;
  }
  return 999999;
}

function isItemNumberMatch(valA, valB) {
  if (valA === valB) return true;
  var strA = String(valA || "").trim();
  var strB = String(valB || "").trim();
  if (strA.toLowerCase() === strB.toLowerCase()) return true;

  var numA = parseNumericItemNumber(valA);
  var numB = parseNumericItemNumber(valB);
  if (numA !== 999999 && numB !== 999999 && numA === numB) {
    return true;
  }
  return false;
}

// Columns 1-13. Alt texts and the Drive link are written by writeItemRow and savePhotosAndLink.
function formatItemRow(sheet, item) {
  var idVal = item.id || item.item_number || "";
  var titleVal = item.sourceTitle || item.scrapedTitle || item.title || "";
  var linkVal = item.source_url || item.sourceUrl || item.link || "";
  var photoReadyVal = Boolean(item.edited_photos_ready || item.editedPhotoReady);
  var statusVal = item.status || (item.published ? "Published" : "Draft");
  var categoryVal = item.etsyCategory || item.category || "";
  var etsyTitleVal = item.etsyTitle || item.title || "";
  var descVal = item.etsyDescription || item.description || "";
  var tagsVal = item.etsyTags || item.tags || (Array.isArray(item.tags_array) ? item.tags_array.join(", ") : "");
  var aliPriceVal = item.supplier_price || item.aliexpressPrice || item.aliexpress_price || item.price || "";
  var quotPriceVal = item.quotation_price || item.quotationPrice || "";
  var folderVal = item.folder_name || item.folderName || item.relative_folder || "";
  var syncedVal = item.exported_at || item.last_synced || new Date().toISOString().replace("T", " ").substring(0, 19);

  return [
    idVal,
    titleVal,
    linkVal,
    photoReadyVal,
    statusVal,
    categoryVal,
    etsyTitleVal,
    descVal,
    tagsVal,
    aliPriceVal,
    quotPriceVal,
    folderVal,
    syncedVal
  ];
}

function writeItemRow(sheet, row, rowValues, item) {
  sheet.getRange(row, 1, 1, rowValues.length).setValues([rowValues]);
  sheet.getRange(row, findColumn(sheet, "alt_texts")).setValues([[item.alt_texts || ""]]);
  var sellCol = findColumn(sheet, "listing_price");
  if (sellCol > 0) {
    sheet.getRange(row, sellCol).setValues([[item.listing_price || item.listingPrice || ""]]);
  }
  applyRowValidation(sheet, row);
}

function syncSingleItem(sheet, item) {
  var itemNum = item.id || item.item_number || "";
  var targetNumeric = parseNumericItemNumber(itemNum);
  var rowValues = formatItemRow(sheet, item);

  var lastRow = sheet.getLastRow();

  if (lastRow <= 1) {
    writeItemRow(sheet, 2, rowValues, item);
    return { action: "inserted", row: 2, item_number: itemNum };
  }

  var dataRange = sheet.getRange(2, 1, lastRow - 1, 1).getValues();

  for (var i = 0; i < dataRange.length; i++) {
    var existingVal = dataRange[i][0];
    if (isItemNumberMatch(existingVal, itemNum)) {
      var targetRow = i + 2;
      writeItemRow(sheet, targetRow, rowValues, item);
      return { action: "updated", row: targetRow, item_number: itemNum };
    }
  }

  var insertRowIndex = -1;
  for (var j = 0; j < dataRange.length; j++) {
    var rowNum = parseNumericItemNumber(dataRange[j][0]);
    if (rowNum > targetNumeric) {
      insertRowIndex = j + 2;
      break;
    }
  }

  if (insertRowIndex !== -1) {
    sheet.insertRowBefore(insertRowIndex);
    writeItemRow(sheet, insertRowIndex, rowValues, item);
    return { action: "inserted_in_order", row: insertRowIndex, item_number: itemNum };
  } else {
    var newRow = lastRow + 1;
    writeItemRow(sheet, newRow, rowValues, item);
    return { action: "appended", row: newRow, item_number: itemNum };
  }
}

function savePhotosAndLink(sheet, row, item) {
  try {
    var drive = syncPhotosToDrive(item, item.shop_name);
    if (drive.url) {
      sheet.getRange(row, findColumn(sheet, "drive_folder"))
        .setFormula('=HYPERLINK("' + drive.url + '","Open photos")');
    }
    return { saved: drive.saved, renamed: drive.renamed, trashed: drive.trashed, failed: drive.failed };
  } catch (err) {
    return { saved: 0, renamed: 0, trashed: 0, failed: item.photos.length, error: err.toString() };
  }
}

// First folder with this name that is not in the trash, or null.
function findFolder(parent, name) {
  var matches = parent.getFoldersByName(name);
  while (matches.hasNext()) {
    var folder = matches.next();
    if (!folder.isTrashed()) return folder;
  }
  return null;
}

function getDriveRoot() {
  var props = PropertiesService.getScriptProperties();
  var cachedId = props.getProperty(DRIVE_ROOT_PROPERTY);
  if (cachedId) {
    try {
      var cached = DriveApp.getFolderById(cachedId);
      if (!cached.isTrashed()) return cached;
    } catch (err) {}
  }
  var myDrive = DriveApp.getRootFolder();
  var root = findFolder(myDrive, DRIVE_ROOT_NAME) || myDrive.createFolder(DRIVE_ROOT_NAME);
  props.setProperty(DRIVE_ROOT_PROPERTY, root.getId());
  return root;
}

// Makes the product's Drive folder match item.photos. Each saved file keeps its
// photo id in the file description, so a moved photo is renamed, not downloaded
// again. Files without a photo id are yours and are never touched.
function syncPhotosToDrive(item, shopName) {
  var result = { url: "", saved: 0, renamed: 0, trashed: 0, failed: 0 };
  var root = getDriveRoot();
  var shopLabel = String(shopName || "Listings");
  var shopFolder = findFolder(root, shopLabel) || root.createFolder(shopLabel);
  var folderName = String(item.photo_folder || item.folder_name || item.id);
  var folder = findFolder(shopFolder, folderName);
  if (!folder) {
    if (item.photos.length === 0) return result;
    folder = shopFolder.createFolder(folderName);
  }
  result.url = folder.getUrl();

  var wanted = {};
  item.photos.forEach(function(photo) { wanted[photo.variant_id] = photo; });

  var present = {};
  var isPhotoId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  var files = folder.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    var photoId = file.getDescription() || "";
    if (file.isTrashed() || !isPhotoId.test(photoId)) continue;
    if (!wanted[photoId] || present[photoId]) {
      file.setTrashed(true);
      result.trashed++;
      continue;
    }
    present[photoId] = true;
    if (file.getName() !== wanted[photoId].file_name) {
      file.setName(wanted[photoId].file_name);
      result.renamed++;
    }
  }

  var missing = item.photos.filter(function(photo) { return !present[photo.variant_id]; });
  if (missing.length === 0) return result;

  var responses;
  try {
    responses = UrlFetchApp.fetchAll(missing.map(function(photo) {
      return { url: photo.url, muteHttpExceptions: true };
    }));
  } catch (err) {
    result.failed = missing.length;
    return result;
  }

  for (var i = 0; i < missing.length; i++) {
    try {
      if (responses[i].getResponseCode() !== 200) throw new Error("Photo not available");
      var blob = responses[i].getBlob();
      if (String(blob.getContentType()).indexOf("image/") !== 0) throw new Error("Not an image");
      folder.createFile(blob.setName(missing[i].file_name)).setDescription(missing[i].variant_id);
      result.saved++;
    } catch (err) {
      result.failed++;
    }
  }
  return result;
}

function applyRowValidation(sheet, row) {
  try {
    var checkboxCell = sheet.getRange(row, 4);
    checkboxCell.insertCheckboxes();
    
    var statusCell = sheet.getRange(row, 5);
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInList(STATUS_OPTIONS, true)
      .setAllowInvalid(false)
      .build();
    statusCell.setDataValidation(rule);
  } catch (err) {}
}

function applyColumnFormatting(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  try {
    var numRows = lastRow - 1;
    var checkboxRange = sheet.getRange(2, 4, numRows, 1);
    checkboxRange.insertCheckboxes();

    var statusRange = sheet.getRange(2, 5, numRows, 1);
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInList(STATUS_OPTIONS, true)
      .setAllowInvalid(false)
      .build();
    statusRange.setDataValidation(rule);

    sheet.getRange(2, 1, numRows, 1).setHorizontalAlignment("center");
    sheet.getRange(2, 4, numRows, 1).setHorizontalAlignment("center");
    sheet.getRange(2, 5, numRows, 1).setHorizontalAlignment("center");
    sheet.getRange(2, 10, numRows, 2).setHorizontalAlignment("right");
    sheet.getRange(2, findColumn(sheet, "alt_texts"), numRows, 1).setWrap(true);
  } catch (err) {}
}

function sortSheetByItemNumber(sheet) {
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow > 2 && lastCol > 0) {
    var range = sheet.getRange(2, 1, lastRow - 1, lastCol);
    range.sort({ column: 1, ascending: true });
  }
}
`;

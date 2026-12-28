// /harvest photo drop -> /studio/<id>: drop scenes, reorder the gallery, edit alt text, approve with a typed
// price, download the browser-built Listing Export from Studio, then the batch export from the /catalog selection.
// Proves Gallery Order (positions, Main Photo, reload, images/01-main.jpg), Alt Text saved per photo with no AI call,
// the approved product row, listing.xlsx (copy, price, HYPERLINK cells, alt text), EXIF-free photos, that the
// ZIP is built in the browser (one JSON request + one /api/storage request per photo, no /export/pack), and the
// Catalog batch layout images/<NNN>-<slug>/.
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";

const PRICE = "18.50";

export default async function ({ page, admin, shot, fact, photo, assert, sharp, stamp, dir }) {
  const title = `Verify export lamp ${stamp.slice(0, 19)}`;

  // 1. Seed the product through the real Harvest dropzone.
  await page.goto("/harvest");
  await page.getByRole("heading", { name: "Add Products" }).waitFor();
  await page.locator('#dropzone input[type="file"]').setInputFiles([await photo("supplier.jpg", { r: 200, g: 160, b: 90 })]);
  await page.getByPlaceholder("Hand-poured candle tin, amber glass").fill(title);
  await page.getByRole("button", { name: /^Create product/ }).click();
  const openInStudio = page.getByRole("link", { name: "Open in Studio →" });
  await openInStudio.waitFor({ timeout: 90_000 });
  const productId = (await openInStudio.getAttribute("href")).split("/").pop();
  const { data: product, error: productErr } = await admin
    .from("source_products")
    .select("id,workspace_id,item_number,status,quotation_price")
    .eq("id", productId)
    .single();
  assert.ifError(productErr);
  fact("product created", product);
  await shot("harvest-created");

  // 2. A listing draft comes only from the copy worker or a paid API, so it is inserted directly.
  const { data: draft, error: draftErr } = await admin
    .from("listing_drafts")
    .insert({
      workspace_id: product.workspace_id,
      product_id: productId,
      version: 1,
      title: `Verify export draft ${stamp.slice(0, 19)}`,
      description: "Draft inserted by the studio-approve-export journey.\nSecond line of copy.",
      tags: ["verify export", "brass lamp", "desk light"],
      category: "Home & Living",
    })
    .select("id,version,title,description,tags,category")
    .single();
  assert.ok(!draftErr, `draft inserted: ${draftErr?.message}`);
  fact("draft", draft);

  // 3. Scenes through the real Batch Drop (scrubs EXIF, saves approved into the gallery).
  await page.goto(`/studio/${productId}`);
  await page.locator('[aria-label="Vision copywriter"]').waitFor({ timeout: 60_000 });
  const scenes = [
    await photo("scene-a.jpg", { r: 40, g: 120, b: 200 }),
    await photo("scene-b.jpg", { r: 220, g: 70, b: 60 }),
  ];
  for (const file of scenes) {
    const meta = await sharp(fs.readFileSync(file)).metadata();
    assert.ok(meta.exif, `input ${path.basename(file)} carries EXIF`);
  }
  const batchCard = page
    .locator("div.card")
    .filter({ has: page.getByRole("heading", { name: "Batch Drop Generated Scenes" }) });
  await batchCard.locator('input[type="file"]').setInputFiles(scenes);
  await page.getByText("Scrubbed & saved 2 clean scenes").waitFor({ timeout: 60_000 });
  await shot("scenes-dropped");

  const { data: sceneRows } = await admin
    .from("scene_variants")
    .select("id,approved,format,preset_key,r2_key,position,alt_text")
    .eq("product_id", productId);
  fact("scene_variants", sceneRows);
  assert.equal(sceneRows.length, 2, "two scene_variants rows");
  assert.ok(sceneRows.every((s) => s.approved), "batch-dropped scenes are approved");
  assert.deepEqual(
    sceneRows.map((s) => s.position).sort(),
    [1, 2],
    "drop-backs are appended to the Gallery Order as 1 and 2"
  );
  const firstRow = sceneRows.find((s) => s.position === 1);
  const movedRow = sceneRows.find((s) => s.position === 2);

  // Mean RGB of the stored (scrubbed) bytes, read through the app's own storage route.
  const meanRgb = async (buf) => (await sharp(buf).stats()).channels.slice(0, 3).map((c) => c.mean);
  const storedMean = async (row) => {
    const res = await page.request.get(`/api/storage/${row.r2_key}`);
    assert.equal(res.status(), 200, `stored scene ${row.id} readable`);
    return meanRgb(await res.body());
  };
  const firstMean = await storedMean(firstRow);
  const movedMean = await storedMean(movedRow);
  fact("stored scene colors", { first: firstMean, moved: movedMean });
  const close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 12);
  assert.ok(!close(firstMean, movedMean), "the two scenes are visually distinct");

  // 3b. Gallery order strip: #1 is the Main Photo; move photo 2 earlier.
  const strip = page.locator('section[aria-labelledby="gallery-order-heading"]');
  await strip.waitFor();
  const stripItem = (n) => strip.locator(`li[data-gallery-position="${n}"]`);
  assert.ok(await stripItem(1).getByText("Main photo", { exact: true }).isVisible(), "photo #1 shows Main photo");
  assert.equal(await stripItem(2).getByText("Main photo", { exact: true }).count(), 0, "only #1 is Main photo");
  await page.getByRole("button", { name: "Move photo 2 earlier" }).click();

  let order = null;
  for (let i = 0; i < 40; i++) {
    const { data } = await admin.from("scene_variants").select("id,position").eq("product_id", productId);
    order = Object.fromEntries(data.map((r) => [r.id, r.position]));
    if (order[movedRow.id] === 1) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  fact("positions after Move earlier", order);
  assert.equal(order[movedRow.id], 1, "moved photo now has position 1");
  assert.equal(order[firstRow.id], 2, "former main photo now has position 2");

  // The order survives a reload.
  await page.reload();
  await strip.waitFor({ timeout: 60_000 });
  const mainSrc = await stripItem(1).locator("img").getAttribute("src");
  assert.ok(mainSrc.includes(movedRow.r2_key), "after reload, the moved photo is #1");
  assert.ok(await stripItem(1).getByText("Main photo", { exact: true }).isVisible(), "moved photo shows Main photo");
  await shot("gallery-reordered");

  // 3c. Alt text: type into photo 1, leave photo 2 on its template default. No AI request may fire.
  const aiRequests = [];
  // AI work starts with a POST (copy jobs, scene prompts, scene generation, providers). Plain GETs on mount are fine.
  const onRequest = (req) => {
    if (req.method() === "GET") return;
    const url = req.url();
    if (/\/jobs\b|scene-prompts|copywrit|\/scenes$|openai|googleapis|anthropic/i.test(url)) {
      aiRequests.push(`${req.method()} ${url}`);
    }
  };
  page.on("request", onRequest);
  const ALT = "Brass lamp on oak desk";
  const alt1 = page.getByRole("textbox", { name: "Alt text for photo 1", exact: true });
  const alt2 = page.getByRole("textbox", { name: "Alt text for photo 2", exact: true });
  const defaultAlt2 = `${draft.title} – photo 2`;
  assert.equal(await alt2.inputValue(), defaultAlt2, "photo 2 shows the template default");
  assert.ok(await stripItem(2).getByText("default", { exact: true }).isVisible(), "photo 2 is marked default");
  await alt1.fill(ALT);
  await alt1.press("Tab");

  let altRows = null;
  for (let i = 0; i < 40; i++) {
    const { data } = await admin.from("scene_variants").select("id,alt_text").eq("product_id", productId);
    altRows = Object.fromEntries(data.map((r) => [r.id, r.alt_text]));
    if (altRows[movedRow.id] === ALT) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  page.off("request", onRequest);
  fact("alt_text after edit", altRows);
  fact("AI requests during alt-text edit", aiRequests);
  assert.equal(altRows[movedRow.id], ALT, "photo 1 alt_text saved");
  assert.equal(altRows[firstRow.id], null, "untouched photo 2 keeps alt_text null (template default)");
  assert.deepEqual(aiRequests, [], "alt text makes no AI request");
  await shot("alt-text-saved");

  // 4. Approve with a typed price.
  const price = page.getByPlaceholder("Add price");
  await price.fill(PRICE);
  await page.getByRole("button", { name: `Approve v${draft.version}` }).click();
  await page.getByText(`Version v${draft.version} approved!`).first().waitFor({ timeout: 30_000 });
  await shot("approved");

  const { data: after } = await admin
    .from("source_products")
    .select("status,quotation_price")
    .eq("id", productId)
    .single();
  const { data: approvedDraft } = await admin
    .from("listing_drafts")
    .select("review_status")
    .eq("id", draft.id)
    .single();
  fact("product after approve", after);
  fact("draft after approve", approvedDraft);
  assert.equal(after.status, "approved");
  assert.equal(after.quotation_price, PRICE, "typed price saved");
  assert.equal(approvedDraft.review_status, "approved");

  // 5. Listing Export from Studio: built in the browser from JSON + same-origin photo fetches.
  const downloads = path.join(dir, "downloads");
  fs.mkdirSync(downloads, { recursive: true });
  const exportRequests = [];
  const onExportRequest = (req) => {
    const url = new URL(req.url());
    // Only script requests: the gallery's <img> tags also read /api/storage, but they are not the export.
    if (/\/export\//.test(url.pathname) || (url.pathname.startsWith("/api/storage/") && req.resourceType() === "fetch")) {
      exportRequests.push(`${req.method()} ${url.pathname}`);
    }
  };
  page.on("request", onExportRequest);
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 90_000 }),
    page.getByRole("button", { name: "Pack (.zip)" }).click(),
  ]);
  const zipPath = path.join(downloads, download.suggestedFilename());
  await download.saveAs(zipPath);
  page.off("request", onExportRequest);
  await shot("pack-downloaded");

  fact("export requests", exportRequests);
  const storageGets = exportRequests.filter((r) => r.startsWith("GET /api/storage/"));
  assert.deepEqual(
    exportRequests.filter((r) => r.includes("/export/")),
    [`POST /api/workspaces/${product.workspace_id}/export/listing-data`],
    "one JSON request, no /export/pack"
  );
  assert.deepEqual(
    storageGets.sort(),
    [`GET /api/storage/${movedRow.r2_key}`, `GET /api/storage/${firstRow.r2_key}`].sort(),
    "one /api/storage request per photo"
  );

  const zipName = path.basename(zipPath);
  const folderName = zipName.replace(/^listing-/, "").replace(/\.zip$/, "");
  assert.match(zipName, /^listing-\d{3}-[a-z0-9_-]+\.zip$/, "single export is named listing-<NNN>-<slug>.zip");
  assert.ok(folderName.startsWith(String(product.item_number).padStart(3, "0")), "ZIP name carries the item number");

  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
  fact("zip", { file: zipName, bytes: fs.statSync(zipPath).size, entries: names });
  assert.deepEqual(names, ["images/01-main.jpg", "images/02-photo.jpg", "listing.xlsx"]);

  for (const name of names.filter((n) => n.startsWith("images/"))) {
    const buf = await zip.file(name).async("nodebuffer");
    const meta = await sharp(buf).metadata();
    fact(`zip:${name}`, { bytes: buf.length, format: meta.format, width: meta.width, hasExif: Boolean(meta.exif) });
    assert.equal(meta.format, "jpeg");
    assert.ok(!meta.exif, `${name} carries no EXIF`);
  }

  // 01-main.jpg is the Main Photo (the one moved earlier). The browser zips the stored bytes as they are.
  const mainBytes = await zip.file("images/01-main.jpg").async("nodebuffer");
  const storedMain = await (await page.request.get(`/api/storage/${movedRow.r2_key}`)).body();
  assert.ok(mainBytes.equals(storedMain), "01-main.jpg is the stored moved photo, byte for byte");
  assert.ok(close(await meanRgb(mainBytes), movedMean), "01-main.jpg is the moved Main Photo");
  assert.ok(!close(await meanRgb(mainBytes), firstMean), "01-main.jpg is not the former first photo");

  const single = await readSheet(zip);
  fact("listing.xlsx row 2", single.row(2));
  const r2 = single.row(2);
  assert.deepEqual(single.row(1).slice(0, 11), [
    "Item", "Etsy Title", "Description", "Tags", "Price", "Category", "Photos folder",
    "Photo 1 (main)", "Alt text 1", "Photo 2", "Alt text 2",
  ]);
  assert.equal(r2[0], `#${String(product.item_number).padStart(3, "0")}`);
  assert.equal(r2[1], draft.title, "Etsy Title is the draft title");
  assert.equal(r2[2], draft.description);
  assert.equal(r2[3], draft.tags.join(", "));
  assert.equal(r2[4], PRICE, "price is the typed 18.50");
  assert.equal(r2[5], draft.category);
  assert.equal(r2[6], '=HYPERLINK("images/","Open images folder")');
  assert.ok(r2[7].startsWith('=HYPERLINK("images/01-main.jpg"'), "Photo 1 links images/01-main.jpg");
  assert.equal(r2[8], ALT, "Alt text 1 is the typed alt text");
  assert.ok(r2[9].startsWith('=HYPERLINK("images/02-photo.jpg"'), "Photo 2 links images/02-photo.jpg");
  assert.equal(r2[10], defaultAlt2, "Alt text 2 is the template default");

  // 6. Batch Listing Export from the Catalog selection.
  await page.goto("/catalog");
  await page.getByRole("heading", { name: "My Products" }).waitFor();
  const row = page.getByTestId("catalog-product-card").filter({ hasText: title });
  await row.waitFor();
  await row.getByRole("checkbox", { name: `Select #${String(product.item_number).padStart(3, "0")}` }).click();
  const bulkBar = page.getByTestId("catalog-floating-bulk-bar");
  await bulkBar.getByText("1 selected").waitFor();
  const exportButton = bulkBar.getByRole("button", { name: "Export (.zip)" });
  assert.ok(await exportButton.isEnabled(), "Export listings is enabled for 1 selected row");
  await shot("catalog-selected");

  const catalogRequests = [];
  const onCatalogRequest = (req) => {
    const url = new URL(req.url());
    if (/\/export\//.test(url.pathname)) catalogRequests.push(`${req.method()} ${url.pathname}`);
  };
  page.on("request", onCatalogRequest);
  const [batchDownload] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), exportButton.click()]);
  const batchPath = path.join(downloads, batchDownload.suggestedFilename());
  await batchDownload.saveAs(batchPath);
  page.off("request", onCatalogRequest);
  await page.getByText("Exported 1 listing").first().waitFor({ timeout: 30_000 });
  await shot("catalog-exported");

  fact("catalog export requests", catalogRequests);
  assert.deepEqual(catalogRequests, [`POST /api/workspaces/${product.workspace_id}/export/listing-data`]);
  assert.match(path.basename(batchPath), /^listings-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.zip$/, "batch ZIP name");
  assert.ok(await bulkBar.getByText("1 selected").isVisible(), "the selection stays after the export");

  const batchZip = await JSZip.loadAsync(fs.readFileSync(batchPath));
  const batchNames = Object.keys(batchZip.files).filter((n) => !batchZip.files[n].dir).sort();
  fact("batch zip", { file: path.basename(batchPath), bytes: fs.statSync(batchPath).size, entries: batchNames });
  assert.deepEqual(batchNames, [`images/${folderName}/01-main.jpg`, `images/${folderName}/02-photo.jpg`, "listing.xlsx"]);

  const batch = await readSheet(batchZip);
  const b2 = batch.row(2);
  fact("batch listing.xlsx row 2", b2);
  assert.equal(batch.rowCount, 2, "header + one listing row");
  assert.deepEqual(b2.slice(0, 6), r2.slice(0, 6), "batch row 2 copy matches the Studio export");
  assert.deepEqual([b2[8], b2[10]], [r2[8], r2[10]], "batch alt text matches the Studio export");
  assert.equal(b2[6], `=HYPERLINK("images/${folderName}/","Open images folder")`);
  assert.ok(b2[7].startsWith(`=HYPERLINK("images/${folderName}/01-main.jpg"`), "batch Photo 1 links inside the folder");
}

const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s) =>
  s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e) =>
    e[0] === "#"
      ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      : XML_ENTITIES[e]
  );

/** Reads listing.xlsx from a ZIP: text cells resolved through sharedStrings, formula cells as "=<formula>". */
async function readSheet(zip) {
  const xlsx = await JSZip.loadAsync(await zip.file("listing.xlsx").async("nodebuffer"));
  const sheet = await xlsx.file("xl/worksheets/sheet1.xml").async("string");
  const sharedXml = (await xlsx.file("xl/sharedStrings.xml")?.async("string")) ?? "";
  const shared = [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    unescapeXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""))
  );
  const rows = new Map();
  for (const rowMatch of sheet.matchAll(/<row [^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const c of rowMatch[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = [...c[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const body = c[3] ?? "";
      const f = body.match(/<f>([\s\S]*?)<\/f>/);
      const v = body.match(/<v>([\s\S]*?)<\/v>/);
      const t = body.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/);
      if (f) cells[col] = `=${unescapeXml(f[1])}`;
      else if (/t="s"/.test(c[2]) && v) cells[col] = shared[Number(v[1])];
      else if (t) cells[col] = unescapeXml(t[1]);
      else if (v) cells[col] = unescapeXml(v[1]);
    }
    rows.set(Number(rowMatch[1]), cells);
  }
  return { row: (n) => rows.get(n) ?? [], rowCount: rows.size };
}

// /harvest photo drop -> /studio/<id>: drop scenes, reorder the gallery, edit alt text, approve with a typed
// price, export the listing pack ZIP.
// Proves Gallery Order (positions, Main Photo, reload, pack scene-01), Alt Text saved per photo with no AI call,
// the approved product row, the price in the pack, EXIF-free scene photos and copy that matches the draft.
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

  // 5. Export the listing pack from the UI.
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 60_000 }),
    page.getByRole("button", { name: "Pack (.zip)" }).click(),
  ]);
  const downloads = path.join(dir, "downloads");
  fs.mkdirSync(downloads, { recursive: true });
  const zipPath = path.join(downloads, download.suggestedFilename());
  await download.saveAs(zipPath);
  await shot("pack-downloaded");

  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const names = Object.keys(zip.files).sort();
  fact("zip", { file: path.basename(zipPath), bytes: fs.statSync(zipPath).size, entries: names });
  assert.deepEqual(names, [
    "listing.json",
    "listing.txt",
    "scene-01-external_i2i_upload.jpeg",
    "scene-02-external_i2i_upload.jpeg",
  ]);

  for (const name of names.filter((n) => n.startsWith("scene-"))) {
    const buf = await zip.file(name).async("nodebuffer");
    const meta = await sharp(buf).metadata();
    fact(`zip:${name}`, { bytes: buf.length, format: meta.format, width: meta.width, hasExif: Boolean(meta.exif) });
    assert.equal(meta.format, "jpeg");
    assert.ok(!meta.exif, `${name} carries no EXIF`);
  }

  // scene-01 is the Main Photo (the one moved earlier), not the first row the DB returns.
  // The pack re-encodes, so compare mean colour rather than bytes.
  const packMean = await meanRgb(await zip.file("scene-01-external_i2i_upload.jpeg").async("nodebuffer"));
  fact("pack scene-01 color", packMean);
  assert.ok(close(packMean, movedMean), "pack scene-01 is the moved Main Photo");
  assert.ok(!close(packMean, firstMean), "pack scene-01 is not the former first photo");

  // Copy files match the approved draft and the typed price.
  const json = JSON.parse(await zip.file("listing.json").async("string"));
  fact("listing.json listing", json.listing);
  assert.equal(json.product.id, productId);
  assert.equal(json.product.status, "approved");
  assert.equal(json.product.quotation_price, PRICE);
  assert.deepEqual(json.listing, {
    title: draft.title,
    category: draft.category,
    price: PRICE,
    tags: draft.tags,
    description: draft.description,
  });
  assert.equal(json.scenes.length, 2, "listing.json lists both approved scenes");

  const txt = await zip.file("listing.txt").async("string");
  fact("listing.txt", txt);
  for (const expected of [
    `TITLE:\n${draft.title}\n`,
    `CATEGORY:\n${draft.category}\n`,
    `PRICE:\n$${PRICE}\n`,
    `TAGS:\n${draft.tags.join(", ")}\n`,
    `DESCRIPTION:\n${draft.description}\n`,
  ]) {
    assert.ok(txt.includes(expected), `listing.txt contains ${JSON.stringify(expected)}`);
  }
}

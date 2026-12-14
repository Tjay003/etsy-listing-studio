// /harvest raw photo dropzone -> new product -> visible in /catalog, rows + files on disk.
import fs from "node:fs";
import path from "node:path";

export default async function ({ page, admin, shot, fact, photo, assert, sharp, stamp, ROOT }) {
  const title = `Verify brass candle holder ${stamp.slice(0, 19)}`;
  const files = [
    await photo("front.jpg", { r: 181, g: 134, b: 60 }),
    await photo("side.jpg", { r: 90, g: 70, b: 40 }),
  ];

  await page.goto("/harvest");
  await page.getByRole("heading", { name: "Add Products" }).waitFor();
  await shot("harvest-loaded");

  // The dropzone's hidden <input type=file> is the same one "browse" opens.
  await page.locator('#dropzone input[type="file"]').setInputFiles(files);
  await page.getByPlaceholder("Hand-poured candle tin, amber glass").fill(title);
  await page.getByPlaceholder("Supplier says 8 oz soy wax, cotton wick. No text listing.").fill(
    "Solid brass, 12 cm tall, fits standard taper candles.",
  );
  await page.locator("#dropzone").getByText("1 REF").waitFor();
  await shot("photos-selected");

  await page.getByRole("button", { name: /^Create product/ }).click();
  const openInStudio = page.getByRole("link", { name: "Open in Studio →" });
  await openInStudio.waitFor({ timeout: 90_000 });
  await shot("upload-success");

  const productId = (await openInStudio.getAttribute("href")).split("/").pop();
  fact("productId", productId);

  // Side effects: product row, image rows, bytes on local disk (never R2 under the harness).
  const { data: product, error } = await admin
    .from("source_products")
    .select("id,title,notes,status,item_number,reference_image_id,workspace_id")
    .eq("id", productId)
    .single();
  assert.ifError(error);
  assert.equal(product.title, title);
  fact("product", product);

  const { data: images } = await admin
    .from("product_images")
    .select("id,role,storage_kind,r2_key,sort_index")
    .eq("product_id", productId)
    .order("sort_index");
  assert.equal(images.length, 2, "two product_images rows");
  fact("images", images);

  for (const img of images) {
    assert.ok(img.r2_key, `image ${img.id} has a storage key`);
    const onDisk = path.join(ROOT, ".scratch", "local-storage", ...img.r2_key.split("/"));
    assert.ok(fs.existsSync(onDisk), `stored bytes exist on local disk: ${onDisk}`);
    const meta = await sharp(fs.readFileSync(onDisk)).metadata();
    fact(`stored:${img.r2_key}`, { bytes: fs.statSync(onDisk).size, format: meta.format, hasExif: Boolean(meta.exif) });
    // The input photos carry EXIF (see photo() in drive.mjs); the stored ones must not.
    assert.equal(meta.exif, undefined, "stored photo has no EXIF");
    assert.equal(meta.width, 900, "stored photo keeps its pixel size");
  }

  await page.goto("/catalog");
  await page.getByRole("heading", { level: 1 }).waitFor();
  // Catalog renders a compact list (<lg) and a table (lg+); only one is visible.
  await page.getByText(title).filter({ visible: true }).first().waitFor();
  await shot("catalog-shows-product");

  await openInStudioFromCatalog(page, productId);
  await shot("studio-opened");
}

async function openInStudioFromCatalog(page, productId) {
  await page.locator(`a[href="/studio/${productId}"]`).filter({ visible: true }).first().click();
  await page.waitForURL(`**/studio/${productId}`);
  await page.locator('[aria-label="Vision copywriter"]').waitFor({ timeout: 60_000 });
}

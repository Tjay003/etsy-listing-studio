// /catalog Trash tab: Delete forever removes a trashed product for good (row, image rows, stored files,
// usage counter) and leaves every other product alone. Makes its own two products through /harvest, so it
// needs nothing first. The deleted product is gone on purpose; the second one stays live.
import fs from "node:fs";
import path from "node:path";
import { listFiles } from "../lib.mjs";

export default async function ({ page, admin, shot, fact, photo, assert, stamp, ROOT }) {
  const doomed = await harvestProduct("Verify delete forever", { r: 150, g: 60, b: 60 });
  const kept = await harvestProduct("Verify keep me", { r: 60, g: 150, b: 60 });
  fact("products", { doomed, kept });
  assert.equal(storedFiles(doomed).length, 1, "the product to delete has one stored photo");
  assert.equal(storedFiles(kept).length, 1, "the product to keep has one stored photo");
  const usageBefore = await usage();

  await page.goto("/catalog");
  await page.getByRole("heading", { name: "Catalog & Ingest" }).waitFor();
  // lg+ viewport: the desktop <table> is the visible list; the mobile list is not made of rows.
  const row = page.getByRole("row").filter({ hasText: doomed.title });
  await row.waitFor();
  const deleteButton = row.getByRole("button", { name: "Delete forever", exact: true });
  assert.equal(await deleteButton.count(), 0, "a live row has no Delete forever button");

  await row.getByRole("button", { name: "Move to Trash", exact: true }).click();
  const trashDialog = page.getByRole("dialog", { name: "Move listing to Trash?" });
  await trashDialog.waitFor();
  await trashDialog.getByRole("button", { name: "Move to Trash", exact: true }).click();
  await trashDialog.waitFor({ state: "hidden" });
  await poll("trashed_at is set", async () => Boolean((await productRow(doomed.id))?.trashed_at));

  await page.getByRole("button", { name: /^Trash \(\d+\)$/ }).click();
  await row.waitFor();
  await row.getByRole("button", { name: "Restore", exact: true }).waitFor();
  await deleteButton.waitFor();
  await shot("trash-tab");

  // Cancel changes nothing.
  const dialog = page.getByRole("dialog", { name: "Delete forever?" });
  await deleteButton.click();
  await dialog.waitFor();
  const dialogText = await dialog.innerText();
  assert.ok(
    dialogText.includes(`Permanently delete "${doomed.title}" and all its photos and scenes? This can't be undone.`),
    `dialog copy: ${dialogText}`
  );
  await shot("delete-forever-confirm");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await productRow(doomed.id), "Cancel keeps the product");
  assert.equal(storedFiles(doomed).length, 1, "Cancel keeps the stored photo");
  fact("cancel kept the product", true);

  await deleteButton.click();
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Delete forever", exact: true }).click();
  await page.getByText(/^Deleted .+ forever$/).waitFor();
  await dialog.waitFor({ state: "hidden" });
  await row.waitFor({ state: "detached" });
  await shot("deleted");

  await poll("source_products row is gone", async () => !(await productRow(doomed.id)));
  fact("deleted forever", true);
  const { count: imageRows, error: imageErr } = await admin
    .from("product_images")
    .select("id", { count: "exact", head: true })
    .eq("product_id", doomed.id);
  assert.ifError(imageErr);
  assert.equal(imageRows, 0, "product_images rows are gone");
  assert.deepEqual(storedFiles(doomed), [], "no stored file is left for the product");
  fact("stored files left", 0);

  const usageAfter = await usage();
  fact("storage usage", { before: usageBefore, after: usageAfter });
  assert.ok(usageAfter < usageBefore, "the Workspace's storage usage went down");

  assert.equal((await productRow(kept.id))?.trashed_at, null, "the other product is still live");
  assert.equal(storedFiles(kept).length, 1, "the other product keeps its photo");
  fact("other product untouched", true);

  await page.reload();
  await page.getByRole("heading", { name: "Catalog & Ingest" }).waitFor();
  await page.getByRole("button", { name: /^All \(\d+\)$/ }).click();
  await page.getByRole("row").filter({ hasText: kept.title }).waitFor();
  assert.equal(await row.count(), 0, "the deleted product does not come back after a reload");
  await shot("after-reload");

  async function harvestProduct(name, rgb) {
    const title = `${name} ${stamp.slice(0, 19)}`;
    await page.goto("/harvest");
    await page.getByRole("heading", { name: "Add Products" }).waitFor();
    await page
      .locator('#dropzone input[type="file"]')
      .setInputFiles([await photo(`${name.replaceAll(" ", "-").toLowerCase()}.jpg`, rgb)]);
    await page.getByPlaceholder("Hand-poured candle tin, amber glass").fill(title);
    await page.getByRole("button", { name: /^Create product/ }).click();
    const openInStudio = page.getByRole("link", { name: "Open in Studio →" });
    await openInStudio.waitFor({ timeout: 90_000 });
    const id = (await openInStudio.getAttribute("href")).split("/").pop();
    const { data, error } = await admin.from("source_products").select("workspace_id").eq("id", id).single();
    assert.ifError(error);
    return { id, title, workspaceId: data.workspace_id };
  }

  async function productRow(id) {
    const { data, error } = await admin.from("source_products").select("id,trashed_at").eq("id", id).maybeSingle();
    assert.ifError(error);
    return data;
  }

  async function usage() {
    const { data, error } = await admin
      .from("workspace_storage_usage")
      .select("bytes_used")
      .eq("workspace_id", doomed.workspaceId)
      .maybeSingle();
    assert.ifError(error);
    return Number(data?.bytes_used ?? 0);
  }

  /** Image files on local disk under the product's prefix (empty folders may stay behind). */
  function storedFiles({ workspaceId, id }) {
    const folder = path.join(ROOT, ".scratch", "local-storage", "workspaces", workspaceId, "products", id);
    return fs.existsSync(folder) ? listFiles(folder).filter((f) => !f.endsWith(".contenttype")) : [];
  }

  async function poll(what, check) {
    for (let i = 0; i < 20; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.fail(`Never happened: ${what}`);
  }
}

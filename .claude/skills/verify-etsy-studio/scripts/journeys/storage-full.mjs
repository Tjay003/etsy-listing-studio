// /harvest with the Workspace at its 2 GB storage quota: the upload is refused with the
// "Storage full" alert and a Go to Trash link, no product is created, and the link opens
// Catalog on the Trash tab. The usage counter is put back in `finally`.
import { OPERATOR_EMAIL, workspaceIdFor } from "../lib.mjs";

const QUOTA_BYTES = 2 * 1024 ** 3;

export default async function ({ page, admin, shot, fact, photo, assert, stamp }) {
  const workspaceId = await workspaceIdFor(admin, OPERATOR_EMAIL);
  if (!workspaceId) throw new Error("PRECONDITION: verify operator has no workspace (run the doctor)");
  fact("workspaceId", workspaceId);

  const { data: original, error: readErr } = await admin
    .from("workspace_storage_usage")
    .select("workspace_id,bytes_used,object_count,reconciled_at,updated_at")
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  assert.ifError(readErr);
  fact("usage before", original ?? null);

  const countProducts = async () => {
    const { count, error } = await admin
      .from("source_products")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId);
    assert.ifError(error);
    return count ?? 0;
  };

  try {
    const { error: fillErr } = await admin.from("workspace_storage_usage").upsert({
      workspace_id: workspaceId,
      bytes_used: QUOTA_BYTES,
      object_count: original?.object_count ?? 0,
    });
    assert.ifError(fillErr);
    fact("usage set to", QUOTA_BYTES);

    const productsBefore = await countProducts();

    await page.goto("/harvest");
    await page.getByRole("heading", { name: "Add Products" }).waitFor();
    await page
      .locator('#dropzone input[type="file"]')
      .setInputFiles([await photo("full.jpg", { r: 120, g: 90, b: 60 })]);
    await page
      .getByPlaceholder("Hand-poured candle tin, amber glass")
      .fill(`Verify storage full ${stamp.slice(0, 19)}`);
    await page.getByRole("button", { name: /^Create product/ }).click();

    const alert = page
      .getByRole("alert")
      .filter({ hasText: /^Storage full: 2\.0 of 2 GB used/ });
    await alert.waitFor({ timeout: 60_000 });
    const alertText = (await alert.innerText()).trim();
    assert.match(alertText, /^Storage full: 2\.0 of 2 GB used\. Empty Trash or delete old products/);
    fact("alert text", alertText);

    const goToTrash = alert.getByRole("link", { name: "Go to Trash" });
    assert.equal(await goToTrash.getAttribute("href"), "/catalog?status=trashed");
    assert.equal(
      await page.getByRole("link", { name: "Open in Studio →" }).count(),
      0,
      "no Product created success banner"
    );
    await shot("storage-full-alert");

    const productsAfter = await countProducts();
    assert.equal(productsAfter, productsBefore, "no source_products row created");
    fact("no product created", { productsBefore, productsAfter });

    await goToTrash.click();
    await page.waitForURL(/\/catalog\?status=trashed$/);
    const trashFilter = page.getByRole("button", { name: /^Trash \(\d+\)$/ });
    await trashFilter.waitFor();
    assert.match((await trashFilter.getAttribute("class")) ?? "", /\bbg-accent\b/, "Trash filter is active");
    fact("trash url", page.url());
    await shot("trash-tab");
  } finally {
    // Put the counter back exactly as it was (or remove the row we created).
    const { error: restoreErr } = original
      ? await admin.from("workspace_storage_usage").upsert(original)
      : await admin.from("workspace_storage_usage").delete().eq("workspace_id", workspaceId);
    if (restoreErr) console.error("[storage-full] failed to restore usage row", restoreErr);
    fact("usage restored", !restoreErr);
  }
}

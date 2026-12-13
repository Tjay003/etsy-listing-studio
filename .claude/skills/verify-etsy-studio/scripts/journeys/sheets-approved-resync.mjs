// /sheets + /studio/<id>: only approved listings may go to the sheet, and re-approving a
// listing that was synced before marks its row for re-sync (last_synced_at cleared).
// The verify shop has no webhook URL, so the background re-sync fails and says the row
// is pending on the Sheets page. That is the path a seller without a working script sees.
import { OPERATOR_EMAIL, newestProduct, workspaceIdFor } from "../lib.mjs";

// Sheet preview rows are cards (not <tr>): the nearest block that holds the title and a Sync button.
function sheetRow(page, title) {
  return page
    .getByText(title, { exact: true })
    .filter({ visible: true })
    .first()
    .locator("xpath=ancestor::div[.//button[normalize-space()='Sync']][1]");
}

export default async function ({ page, admin, shot, fact, assert, stamp }) {
  const workspaceId = await workspaceIdFor(admin, OPERATOR_EMAIL);
  const product = await newestProduct(admin, workspaceId);
  fact("product", product);

  // Precondition: synced before, no approved draft, one reviewable draft with a unique title.
  const title = `Verify sheets resync ${stamp}`;
  await admin
    .from("listing_drafts")
    .update({ review_status: "needs_review" })
    .eq("product_id", product.id)
    .eq("review_status", "approved");
  await admin
    .from("source_products")
    .update({ status: "draft", last_synced_at: new Date(Date.now() - 3_600_000).toISOString() })
    .eq("id", product.id);
  const { data: last } = await admin
    .from("listing_drafts")
    .select("version")
    .eq("product_id", product.id)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  const version = (last?.version ?? 0) + 1;
  const { error: draftErr } = await admin.from("listing_drafts").insert({
    workspace_id: workspaceId,
    product_id: product.id,
    version,
    title,
    description: "A draft inserted by the sheets-approved-resync journey.",
    tags: ["verify tag"],
    category: "Home & Living",
  });
  assert.ok(!draftErr, `draft inserted: ${draftErr?.message}`);

  // 1. Sheets: the unapproved row says Needs approval and its Sync button is disabled.
  await page.goto("/sheets");
  const row = sheetRow(page, title);
  await row.waitFor({ timeout: 60_000 });
  await row.scrollIntoViewIfNeeded();
  await row.getByText("Needs approval", { exact: true }).waitFor();
  assert.ok(await row.getByRole("button", { name: "Sync", exact: true }).isDisabled(), "Sync disabled before approval");
  await shot("sheets-needs-approval");

  // 2. Studio: Sync to Sheet is disabled until the version is approved; approving triggers the re-sync.
  await page.goto(`/studio/${product.id}`);
  await page.locator('[aria-label="Vision copywriter"]').waitFor({ timeout: 60_000 });
  assert.ok(await page.getByRole("button", { name: "Sync to Sheet" }).isDisabled(), "Sync to Sheet disabled before approval");
  await shot("studio-sync-disabled");
  await page.getByRole("button", { name: `Approve v${version}` }).click();
  await page.getByText(`Version v${version} approved!`).first().waitFor({ timeout: 30_000 });
  await page.getByText(/Sheet row not updated: .*It is pending on the Sheets page\./).first().waitFor({ timeout: 30_000 });
  await shot("studio-approved-resync-toast");

  const { data: after } = await admin
    .from("source_products")
    .select("status,last_synced_at")
    .eq("id", product.id)
    .single();
  fact("product after approve", after);
  assert.equal(after.status, "approved");
  assert.equal(after.last_synced_at, null, "re-approve cleared last_synced_at so the row is pending again");

  // 3. Sheets: the row is now Approved and its Sync button is enabled.
  await page.goto("/sheets");
  const approvedRow = sheetRow(page, title);
  await approvedRow.waitFor({ timeout: 60_000 });
  await approvedRow.scrollIntoViewIfNeeded();
  await approvedRow.getByText("Approved", { exact: true }).waitFor();
  assert.ok(!(await approvedRow.getByRole("button", { name: "Sync", exact: true }).isDisabled()), "Sync enabled after approval");
  await shot("sheets-approved-pending");
}

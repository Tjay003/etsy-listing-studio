// /studio/<id>: approve a draft on a product with no price, and prove no price is invented.
// Also loads /catalog and /sheets, whose status data now comes from per-product embeds.
import { OPERATOR_EMAIL, newestProduct, workspaceIdFor } from "../lib.mjs";

export default async function ({ page, admin, shot, fact, assert }) {
  const workspaceId = await workspaceIdFor(admin, OPERATOR_EMAIL);
  const product = await newestProduct(admin, workspaceId);
  fact("product", product);

  // Precondition: the product has no price and a reviewable draft.
  await admin.from("source_products").update({ quotation_price: null, status: "draft" }).eq("id", product.id);
  const { data: last } = await admin
    .from("listing_drafts")
    .select("version")
    .eq("product_id", product.id)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  const version = (last?.version ?? 0) + 1;
  const { data: draft, error: draftErr } = await admin
    .from("listing_drafts")
    .insert({
      workspace_id: workspaceId,
      product_id: product.id,
      version,
      title: "Verify approve price draft",
      description: "A draft inserted by the studio-approve-price journey.",
      tags: ["verify tag"],
      category: "Home & Living",
    })
    .select("id,version,title")
    .single();
  assert.ok(!draftErr, `draft inserted: ${draftErr?.message}`);
  fact("draft", draft);

  await page.goto(`/studio/${product.id}`);
  await page.locator('[aria-label="Vision copywriter"]').waitFor({ timeout: 60_000 });
  const price = page.getByPlaceholder("Add price");
  await price.waitFor();
  assert.equal(await price.inputValue(), "", "price field starts empty, not 24.00");
  await shot("studio-empty-price");

  await page.getByRole("button", { name: `Approve v${version}` }).click();
  await page.getByText(`Version v${version} approved!`).first().waitFor({ timeout: 30_000 });
  await shot("approved");

  const { data: after } = await admin
    .from("source_products")
    .select("status,quotation_price")
    .eq("id", product.id)
    .single();
  const { data: approvedDraft } = await admin
    .from("listing_drafts")
    .select("review_status")
    .eq("id", draft.id)
    .single();
  fact("product after approve", after);
  fact("draft after approve", approvedDraft);
  assert.equal(after.status, "approved");
  assert.equal(after.quotation_price, null, "no price was invented");
  assert.equal(approvedDraft.review_status, "approved");

  await page.goto("/catalog");
  await page.getByText(product.title).filter({ visible: true }).first().waitFor({ timeout: 60_000 });
  await shot("catalog");

  // Sheets shows a product by the draft a sync would send: the approved one.
  await page.goto("/sheets");
  await page.getByText(draft.title ?? "Verify approve price draft").filter({ visible: true }).first().waitFor({ timeout: 60_000 });
  await shot("sheets");
}

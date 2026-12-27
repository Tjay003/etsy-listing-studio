// /catalog: inspect a product's scraped details, move it to Trash (confirm dialog), find it under the
// Trash filter, restore it. Leaves the product live again. Needs a product (drive harvest-photo-drop first).
import { OPERATOR_EMAIL, newestProduct, workspaceIdFor } from "../lib.mjs";

export default async function ({ page, admin, shot, fact, assert }) {
  const workspaceId = await workspaceIdFor(admin, OPERATOR_EMAIL);
  const product = await newestProduct(admin, workspaceId);
  fact("product", product);

  await page.goto("/catalog");
  await page.getByRole("heading", { name: "My Products" }).waitFor();
  // Cards-only Catalog view: products render as catalog-product-card elements.
  const row = page.getByTestId("catalog-product-card").filter({ hasText: product.title });
  await row.waitFor();
  await shot("catalog-row");

  // Select checkboxes: named, and they expose checked / mixed / unchecked.
  const all = page.getByRole("checkbox", { name: "Select all products" });
  const box = row.getByRole("checkbox", { name: /^Select #/ });
  const rows = await page.getByRole("checkbox", { name: /^Select #/ }).count();
  assert.equal(await box.getAttribute("aria-checked"), "false");
  await box.click();
  assert.equal(await box.getAttribute("aria-checked"), "true");
  const partial = await all.getAttribute("aria-checked");
  assert.equal(partial, rows > 1 ? "mixed" : "true", "select-all shows a partial selection");
  fact("select-all with one row ticked", `${partial} (${rows} rows)`);
  await shot("one-row-selected");
  await box.press("Space");
  assert.equal(await box.getAttribute("aria-checked"), "false", "Space unticks the row");

  await row.getByRole("button", { name: "Details" }).click();
  const details = page.getByRole("dialog", { name: "Scraped details inspector" });
  await details.waitFor();
  await details.getByText(product.title).first().waitFor();
  await shot("details-modal");
  await details.getByRole("button", { name: "Close" }).first().click();
  await details.waitFor({ state: "hidden" });

  await row.getByRole("button", { name: "Move to Trash" }).click();
  const confirm = page.getByRole("dialog", { name: "Move listing to Trash?" });
  await confirm.waitFor();
  const confirmText = await confirm.innerText();
  assert.match(confirmText, /You can restore it for 30 days\. After that it is deleted for good, with its photos\./);
  fact("trash dialog copy", confirmText);
  await shot("trash-confirm");
  await confirm.getByRole("button", { name: "Move to Trash" }).click();
  await confirm.waitFor({ state: "hidden" });
  await row.waitFor({ state: "detached" }).catch(() => {}); // optimistic UI may keep it dimmed under "All"

  await expectTrashed(admin, product.id, true, assert);
  fact("trashed_at set", true);

  await page.getByRole("button", { name: /^Trash \(\d+\)$/ }).click();
  const trashedRow = page.getByTestId("catalog-product-card").filter({ hasText: product.title });
  await trashedRow.waitFor();
  await shot("trash-filter-shows-product");

  await trashedRow.getByRole("button", { name: "Restore" }).click();
  await page.waitForTimeout(1500);
  await expectTrashed(admin, product.id, false, assert);
  fact("restored (trashed_at null)", true);
  await shot("restored");
}

async function expectTrashed(admin, productId, trashed, assert) {
  for (let i = 0; i < 20; i++) {
    const { data } = await admin.from("source_products").select("trashed_at").eq("id", productId).single();
    if (Boolean(data?.trashed_at) === trashed) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.fail(`source_products.trashed_at never became ${trashed ? "set" : "null"}`);
}

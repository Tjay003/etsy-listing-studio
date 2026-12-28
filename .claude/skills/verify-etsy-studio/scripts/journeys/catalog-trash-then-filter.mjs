// /catalog: click the Trash tab while the refresh after Move to Trash is still loading. Next drops that
// refresh when the URL changes; the Catalog must run it again, or the product stays listed as live.
// Two refreshes are held back so the order is always the one that shows the bug:
//   1. the refresh on page load answers after the move, with the list from before it;
//   2. the refresh after the move is still running when the tab is clicked.
// Makes its own product.
import { harvestProduct } from "../lib.mjs";

const gate = () => {
  let open;
  const opened = new Promise((r) => (open = r));
  return { open, opened };
};

export default async function (ctx) {
  const { page, admin, shot, fact, assert } = ctx;
  const product = await harvestProduct(ctx, "Verify trash then filter", { r: 90, g: 90, b: 160 });
  fact("product", product);

  const [oldListRead, moved, secondRefresh, clicked] = [gate(), gate(), gate(), gate()];
  let refreshes = 0;
  await page.route(
    (url) => url.pathname === "/catalog",
    async (route) => {
      if (route.request().headers()["rsc"] !== "1") return route.continue();
      const n = ++refreshes;
      const response = await route.fetch();
      if (n === 1) {
        oldListRead.open();
        await moved.opened;
      } else if (n === 2) {
        secondRefresh.open();
        await clicked.opened;
      }
      await route.fulfill({ response }).catch(() => {}); // the page may have dropped the request
    }
  );

  await page.goto("/catalog");
  await page.getByRole("heading", { name: "My Products" }).waitFor();
  const row = page.getByTestId("catalog-product-card").filter({ hasText: product.title });
  await row.waitFor();
  await within(oldListRead.opened, "the refresh on page load never started");

  await row.getByRole("button", { name: "Move to Trash", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Move listing to Trash?" });
  await dialog.waitFor();
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(product.id));
  await dialog.getByRole("button", { name: "Move to Trash", exact: true }).click();
  assert.equal((await patched).status(), 200);
  const { data } = await admin.from("source_products").select("trashed_at").eq("id", product.id).single();
  assert.ok(data.trashed_at, "the product is in Trash in the database");
  moved.open();
  await within(secondRefresh.opened, "the refresh after Move to Trash never started");

  await page.getByRole("button", { name: /^Trash \(\d+\)$/ }).click();
  assert.match(page.url(), /status=trashed/);
  await shot("trash-tab-while-refreshing");
  clicked.open();

  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500); // an old list would replace the right one in this time
  fact("catalog refreshes", refreshes);
  await shot("trash-tab-after-refresh");
  assert.equal(await row.getByRole("button", { name: "Restore", exact: true }).count(), 1, "the product is listed under Trash");
}

/** Rejects instead of hanging when a refresh that must happen does not. */
function within(promise, message) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), 30_000))]);
}

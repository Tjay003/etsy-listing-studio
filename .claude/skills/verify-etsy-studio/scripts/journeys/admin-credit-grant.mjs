// /admin as the platform admin (PLATFORM_ADMIN_EMAILS is set to verify-admin@studio.local by launch.mjs):
// grant credits to the verify operator's workspace and prove the wallet + ledger changed.
import { ADMIN_EMAIL, OPERATOR_EMAIL, workspaceIdFor } from "../lib.mjs";

export const email = ADMIN_EMAIL;
const GRANT = 500;

export default async function ({ page, admin, shot, fact, assert, stamp }) {
  const workspaceId = await workspaceIdFor(admin, OPERATOR_EMAIL);
  const before = await wallet(admin, workspaceId);
  fact("wallet before", before);
  const reason = `verify harness grant ${stamp.slice(0, 19)}`;

  await page.goto("/admin");
  await page.getByRole("heading", { name: "Platform Admin" }).waitFor();

  // Pagination: 25 workspace rows per page (+1 header row) once there are more than 25.
  const table = page.getByRole("region", { name: "Workspace credit balances" });
  const pager = page.getByRole("navigation", { name: "Workspaces pagination" });
  const bodyRows = () => table.locator("tbody tr").count();
  if (await pager.isVisible()) {
    assert.equal(await bodyRows(), 25, "first page shows 25 workspaces");
    await pager.getByText("Page 1 /").waitFor();
    await shot("admin-page-1");
    await pager.getByRole("button", { name: "Next" }).click();
    await pager.getByText("Page 2 /").waitFor();
    fact("pager", await pager.innerText());
  } else {
    fact("pager", "hidden (25 or fewer workspaces)");
  }

  await page.getByRole("searchbox", { name: "Search workspaces" }).fill(OPERATOR_EMAIL);
  const row = page.getByRole("row").filter({ hasText: OPERATOR_EMAIL });
  await row.first().waitFor();
  assert.equal(await bodyRows(), 1, "search resets to page 1 with only the match");
  await shot("admin-row");

  await row.first().getByRole("button", { name: "Grant / Adjust" }).click();
  const modal = page.locator('[aria-label="Grant or adjust credits"]');
  await modal.waitFor();
  await modal.getByRole("spinbutton").fill(String(GRANT));
  await modal.getByPlaceholder("e.g. Beta tester starter grant").fill(reason);
  await shot("grant-form");
  await modal.getByRole("button", { name: "Apply Adjustment" }).click();
  await modal.waitFor({ state: "hidden", timeout: 30_000 });
  await shot("after-grant");

  const after = await wallet(admin, workspaceId);
  fact("wallet after", after);
  assert.equal(after.total - before.total, GRANT, `wallet total grew by ${GRANT}`);

  const { data: ledger } = await admin
    .from("credit_ledger")
    .select("credits_delta,action_type,metadata,created_at")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  fact("newest ledger row", ledger);
  assert.equal(ledger.credits_delta, GRANT);
  assert.ok(JSON.stringify(ledger.metadata).includes(reason), "ledger row carries the reason");
}

async function wallet(admin, workspaceId) {
  const { data } = await admin
    .from("credit_wallets")
    .select("monthly_credits_remaining,topup_credits_balance")
    .eq("workspace_id", workspaceId)
    .single();
  return { ...data, total: (data?.monthly_credits_remaining ?? 0) + (data?.topup_credits_balance ?? 0) };
}

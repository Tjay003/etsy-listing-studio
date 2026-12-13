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
  await page.getByRole("searchbox", { name: "Search workspaces" }).fill(OPERATOR_EMAIL);
  const row = page.getByRole("row").filter({ hasText: OPERATOR_EMAIL });
  await row.first().waitFor();
  await shot("admin-row", { fullPage: false }); // unpaginated table can be 70k px tall

  await row.first().getByRole("button", { name: "Grant / Adjust" }).click();
  const modal = page.locator('[aria-label="Grant or adjust credits"]');
  await modal.waitFor();
  await modal.getByRole("spinbutton").fill(String(GRANT));
  await modal.getByPlaceholder("e.g. Beta tester starter grant").fill(reason);
  await shot("grant-form", { fullPage: false });
  await modal.getByRole("button", { name: "Apply Adjustment" }).click();
  await modal.waitFor({ state: "hidden", timeout: 30_000 });
  await shot("after-grant", { fullPage: false });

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

// /admin as the platform admin (PLATFORM_ADMIN_EMAILS is set to verify-admin@studio.local by launch.mjs):
// grant credits to the verify operator's workspace and prove the wallet + ledger changed.
// Also proves the Storage column (operator pinned to 1.5 GB, then restored) and the Bucket Storage card.
import { ADMIN_EMAIL, OPERATOR_EMAIL, workspaceIdFor } from "../lib.mjs";

export const email = ADMIN_EMAIL;
const GRANT = 500;
const STORAGE_BYTES = 1.5 * 1024 ** 3;

export default async function ({ page, admin, shot, fact, assert, stamp }) {
  const workspaceId = await workspaceIdFor(admin, OPERATOR_EMAIL);
  const before = await wallet(admin, workspaceId);
  fact("wallet before", before);
  const reason = `verify harness grant ${stamp.slice(0, 19)}`;

  // Storage column: pin the operator's usage to 1.5 GB (restored in finally).
  const savedUsage = await storageUsage(admin, workspaceId);
  fact("storage usage before", savedUsage);
  await setStorageUsage(admin, workspaceId, { bytes_used: STORAGE_BYTES, object_count: 3 });
  try {
    await grantJourney({ page, admin, shot, fact, assert, workspaceId, before, reason });
  } finally {
    if (savedUsage) await setStorageUsage(admin, workspaceId, savedUsage);
    else await admin.from("workspace_storage_usage").delete().eq("workspace_id", workspaceId);
  }
}

async function grantJourney({ page, admin, shot, fact, assert, workspaceId, before, reason }) {
  await page.goto("/admin");
  await page.getByRole("heading", { name: "Platform Admin" }).waitFor();

  const bucketCard = page.getByTestId("admin-bucket-storage");
  await bucketCard.getByText("Bucket Storage").waitFor();
  assert.ok(
    await bucketCard.getByRole("progressbar", { name: "Bucket storage used" }).isVisible(),
    "Bucket Storage card has its progress bar"
  );

  // Pagination: 25 workspace rows per page (+1 header row) once there are more than 25.
  const table = page.getByRole("region", { name: "Workspace credit balances" });
  const pager = page.getByRole("navigation", { name: "Workspaces pagination" });
  const bodyRows = () => table.locator("tbody tr").count();
  if (await pager.isVisible()) {
    assert.equal(await bodyRows(), 25, "first page shows 25 workspaces");
    // The pager shows the real number of workspaces, even past PostgREST's 1,000-row cap.
    const { count } = await admin.from("workspaces").select("id", { count: "exact", head: true });
    const range = await pager.getByText(/^1–25 of /).innerText();
    assert.equal(range, `1–25 of ${count.toLocaleString("en-US")}`, "pager shows the true total");
    const firstRow = await table.locator("tbody tr").first().innerText();
    await pager.getByText("Page 1 /").waitFor();
    await shot("admin-page-1");
    await pager.getByRole("button", { name: "Next" }).click();
    await pager.getByText("Page 2 /").waitFor();
    assert.notEqual(await table.locator("tbody tr").first().innerText(), firstRow, "page 2 shows other workspaces");
    fact("pager", await pager.innerText());
  } else {
    fact("pager", "hidden (25 or fewer workspaces)");
  }

  await page.getByRole("searchbox", { name: "Search workspaces" }).fill(OPERATOR_EMAIL);
  const row = page.getByRole("row").filter({ hasText: OPERATOR_EMAIL });
  await row.first().waitFor();
  await table.locator('[aria-busy="false"]').waitFor();
  assert.equal(await bodyRows(), 1, "search resets to page 1 with only the match");
  await shot("admin-row");

  const storageText = await row.first().getByTestId("admin-storage-cell").innerText();
  assert.ok(storageText.includes("1.5 / 2 GB"), `storage cell shows 1.5 / 2 GB (got "${storageText}")`);
  fact("admin storage column", true);
  fact("bucket storage card", await bucketCard.innerText());
  await shot("admin-storage");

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

async function storageUsage(admin, workspaceId) {
  const { data } = await admin
    .from("workspace_storage_usage")
    .select("bytes_used,object_count,reconciled_at")
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  return data;
}

async function setStorageUsage(admin, workspaceId, values) {
  const { error } = await admin
    .from("workspace_storage_usage")
    .upsert({ workspace_id: workspaceId, ...values });
  if (error) throw new Error(`workspace_storage_usage upsert: ${error.message}`);
}

async function wallet(admin, workspaceId) {
  const { data } = await admin
    .from("credit_wallets")
    .select("monthly_credits_remaining,topup_credits_balance")
    .eq("workspace_id", workspaceId)
    .single();
  return { ...data, total: (data?.monthly_credits_remaining ?? 0) + (data?.topup_credits_balance ?? 0) };
}

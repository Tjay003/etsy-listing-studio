// /studio/<id>: queue a vision copywriting job in the default cli_queue ($0) mode and prove the job row.
// Completion needs a CLI worker pointed at THIS server (see features/studio-copywriter.md Gotchas);
// this journey stops at "queued" and does not start agy/claude.
import { OPERATOR_EMAIL, newestProduct, workspaceIdFor } from "../lib.mjs";

export default async function ({ page, admin, shot, fact, assert }) {
  const workspaceId = await workspaceIdFor(admin, OPERATOR_EMAIL);
  const { data: ws } = await admin.from("workspaces").select("copywriting_mode").eq("id", workspaceId).single();
  fact("copywriting_mode", ws.copywriting_mode);
  assert.equal(ws.copywriting_mode, "cli_queue", "journey covers the default $0 cli_queue mode");

  const product = await newestProduct(admin, workspaceId);
  fact("product", product);
  const since = new Date().toISOString();

  await page.goto(`/studio/${product.id}`);
  const pane = page.locator('[aria-label="Vision copywriter"]');
  await pane.waitFor({ timeout: 60_000 });
  await shot("studio-loaded");

  const trigger = page.getByRole("button", { name: "Regenerate vision copy" });
  if (await trigger.isDisabled()) {
    assert.fail("PRECONDITION: a copy job is already active for this product (Regenerate is disabled)");
  }
  await trigger.click();
  await page.getByText("Queued for local CLI ($0)").first().waitFor({ timeout: 30_000 });
  await shot("job-queued");

  const { data: jobs } = await admin
    .from("jobs")
    .select("id,kind,status,executor,product_id,created_at")
    .eq("product_id", product.id)
    .gte("created_at", since)
    .order("created_at", { ascending: false });
  fact("new jobs", jobs);
  assert.ok(jobs?.length >= 1, "a jobs row was inserted");
  assert.equal(jobs[0].kind, "copywriting.create");
  assert.equal(jobs[0].status, "queued");
}

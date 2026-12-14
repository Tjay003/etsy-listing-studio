import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { getAdminSummary, listAdminWorkspaces } from "@/services/admin-credits-service";

// Over PostgREST's max_rows (1000), where reading whole tables silently drops rows.
const MANY = 1005;

describe("admin workspace paging past 1,000 rows", () => {
  const db = adminClient();
  const tag = `paging-${randomUUID()}`;
  let op: Awaited<ReturnType<typeof createOperator>>;
  let busyWorkspaceId: string;
  let before: Awaited<ReturnType<typeof getAdminSummary>>;
  const seeded = Array.from({ length: MANY }, () => randomUUID());

  beforeAll(async () => {
    op = await createOperator();
    busyWorkspaceId = (await ensureWorkspace(op.client)).workspaceId;
    before = await getAdminSummary(db);

    const workspaces = await db.from("workspaces").insert(
      seeded.map((id, i) => ({
        id,
        name: `${tag} ${i}`,
        owner_id: op.id,
        // Identical timestamps: pages must still not repeat or skip a row.
        created_at: "2026-01-01T00:00:00Z",
      }))
    );
    expect(workspaces.error).toBeNull();
    const wallets = await db
      .from("credit_wallets")
      .upsert(seeded.map((id) => ({ workspace_id: id, topup_credits_balance: 3 })));
    expect(wallets.error).toBeNull();
    const ledger = await db.from("credit_ledger").insert(
      Array.from({ length: MANY }, () => ({
        workspace_id: busyWorkspaceId,
        action_type: "vision_copywriting",
        credits_delta: 0,
        estimated_usd_cost: 0.01,
      }))
    );
    expect(ledger.error).toBeNull();
  });

  afterAll(async () => {
    for (let i = 0; i < seeded.length; i += 100) {
      await db.from("workspaces").delete().in("id", seeded.slice(i, i + 100));
    }
  });

  it("returns the true total and the last page", async () => {
    const { rows, total } = await listAdminWorkspaces(db, { query: tag, page: 41, pageSize: 25 });
    expect(total).toBe(MANY);
    expect(rows).toHaveLength(5);
  });

  it("never repeats or skips a workspace across pages", async () => {
    const ids = new Set<string>();
    for (let page = 1; page <= 11; page++) {
      const { rows } = await listAdminWorkspaces(db, { query: tag, page, pageSize: 100 });
      rows.forEach((r) => ids.add(r.workspaceId));
    }
    expect(ids.size).toBe(MANY);
  });

  it("counts every cloud run of a busy workspace", async () => {
    const { rows } = await listAdminWorkspaces(db, { query: busyWorkspaceId });
    expect(rows).toHaveLength(1);
    expect(rows[0].totalCloudRuns).toBe(MANY);
    expect(rows[0].totalUsdSpent).toBeCloseTo(MANY * 0.01, 4);
  });

  it("finds workspaces by owner email in any case, and treats wildcards as plain text", async () => {
    const byEmail = await listAdminWorkspaces(db, { query: op.email.toUpperCase() });
    expect(byEmail.total).toBe(MANY + 1);
    expect(byEmail.rows[0].ownerEmail).toBe(op.email);
    expect((await listAdminWorkspaces(db, { query: `${tag}%5` })).total).toBe(0);
  });

  it("adds every wallet, workspace and cloud run to the summary", async () => {
    const after = await getAdminSummary(db);
    expect(after.totalCreditsOutstanding - before.totalCreditsOutstanding).toBe(MANY * 3);
    expect(after.workspaceCount - before.workspaceCount).toBe(MANY);
    expect(after.monthlyCloudRuns - before.monthlyCloudRuns).toBe(MANY);
    expect(after.monthlyUsdSpent - before.monthlyUsdSpent).toBeCloseTo(MANY * 0.01, 4);
  });

  it("refuses signed-in operators", async () => {
    const list = await op.client.rpc("admin_list_workspaces", { p_query: "", p_limit: 1, p_offset: 0 });
    expect(list.error?.code).toBe("42501");
    const summary = await op.client.rpc("admin_summary", { p_month_start: new Date().toISOString() });
    expect(summary.error?.code).toBe("42501");
  });
});

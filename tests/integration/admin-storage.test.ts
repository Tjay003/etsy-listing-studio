import { afterAll, describe, expect, it } from "vitest";
import { adminClient, createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import {
  getAdminSummary,
  listAdminWorkspaces,
} from "@/services/admin-credits-service";

const GB = 1024 ** 3;

async function newWorkspace() {
  const op = await createOperator();
  const { workspaceId } = await ensureWorkspace(op.client);
  return workspaceId;
}

describe("admin storage per workspace", () => {
  const created: string[] = [];

  afterAll(async () => {
    if (created.length > 0) {
      await adminClient()
        .from("workspace_storage_usage")
        .delete()
        .in("workspace_id", created);
    }
  });

  it("lists bytes per workspace, sums the bucket and returns the limits", async () => {
    const db = adminClient();
    const before = await getAdminSummary(db);

    const heavy = await newWorkspace();
    const empty = await newWorkspace();
    created.push(heavy);

    const reconciledAt = new Date(Date.now() + 60_000).toISOString();
    const { error } = await db.from("workspace_storage_usage").upsert({
      workspace_id: heavy,
      bytes_used: 1.5 * GB,
      object_count: 42,
      reconciled_at: reconciledAt,
    });
    expect(error).toBeNull();

    const { rows } = await listAdminWorkspaces(db);
    const heavyRow = rows.find((r) => r.workspaceId === heavy);
    const emptyRow = rows.find((r) => r.workspaceId === empty);
    expect(heavyRow).toMatchObject({
      storageBytesUsed: 1.5 * GB,
      storageObjectCount: 42,
    });
    expect(heavyRow?.storageReconciledAt).not.toBeNull();
    expect(new Date(heavyRow!.storageReconciledAt!).getTime()).toBe(
      new Date(reconciledAt).getTime()
    );
    expect(emptyRow).toMatchObject({
      storageBytesUsed: 0,
      storageObjectCount: 0,
      storageReconciledAt: null,
    });

    const after = await getAdminSummary(db);
    expect(after.bucketBytesUsed - before.bucketBytesUsed).toBe(1.5 * GB);
    expect(after.bucketObjectCount - before.bucketObjectCount).toBe(42);
    expect(typeof after.bucketBytesUsed).toBe("number");
    expect(after.workspaceQuotaBytes).toBe(2 * GB);
    expect(after.bucketMaxBytes).toBe(8 * GB);
    expect(after.bucketMaxObjects).toBe(25_000);
    expect(new Date(after.storageReconciledAt!).getTime()).toBe(
      new Date(reconciledAt).getTime()
    );
  });
});

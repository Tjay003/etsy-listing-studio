import { describe, expect, it } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { SupabaseStorageUsageStore } from "@/services/storage-quota-service";
import type { Db } from "@/services/errors";

// Exercises the store methods one Workspace at a time. The full reconcile is
// covered in tests/unit/storage-reconcile.test.ts: running it here would
// overwrite every counter in the shared local database.
describe("SupabaseStorageUsageStore reconcile methods (local Supabase)", () => {
  it("writes absolute values with reconciled_at, reads them back, and knows which Workspaces exist", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const admin = adminClient();
    const store = new SupabaseStorageUsageStore(admin as unknown as Db);

    await store.tryAdd(workspaceId, 10, 1);
    await store.setUsage([{ workspaceId, bytes: 1234, objects: 3 }]);

    const { data: row, error } = await admin
      .from("workspace_storage_usage")
      .select("bytes_used, object_count, reconciled_at")
      .eq("workspace_id", workspaceId)
      .single();
    expect(error).toBeNull();
    expect(Number(row!.bytes_used)).toBe(1234);
    expect(row!.object_count).toBe(3);
    expect(row!.reconciled_at).not.toBeNull();

    const all = await store.listUsage();
    expect(all.find((r) => r.workspaceId === workspaceId)).toEqual({
      workspaceId,
      bytes: 1234,
      objects: 3,
    });

    const gone = "99999999-9999-4999-8999-999999999999";
    const existing = await store.existingWorkspaceIds([workspaceId, gone]);
    expect(existing.has(workspaceId)).toBe(true);
    expect(existing.has(gone)).toBe(false);

    await store.setUsage([{ workspaceId, bytes: 0, objects: 0 }]);
    expect(await store.get(workspaceId)).toEqual({ bytes: 0, objects: 0 });
  });

  it("an Operator cannot write their own counter (no write policy)", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    await op.client
      .from("workspace_storage_usage")
      .upsert({ workspace_id: workspaceId, bytes_used: 0, object_count: 0 });
    const { data } = await adminClient()
      .from("workspace_storage_usage")
      .select("workspace_id")
      .eq("workspace_id", workspaceId);
    expect(data ?? []).toEqual([]);
  });
});

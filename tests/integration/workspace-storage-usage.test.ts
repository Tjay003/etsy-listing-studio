import { describe, expect, it } from "vitest";
import { adminClient, createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";

const BIG = 1_000_000_000_000;

async function newWorkspace() {
  const op = await createOperator();
  const { workspaceId } = await ensureWorkspace(op.client);
  return { op, workspaceId };
}

async function tryAdd(workspaceId: string, bytes: number, objects: number, quota: number, bucketMaxBytes = BIG, bucketMaxObjects = 2_000_000_000) {
  const { data, error } = await adminClient().rpc("try_add_workspace_storage", {
    p_workspace_id: workspaceId,
    p_bytes: bytes,
    p_objects: objects,
    p_quota_bytes: quota,
    p_bucket_max_bytes: bucketMaxBytes,
    p_bucket_max_objects: bucketMaxObjects,
  });
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) as {
    allowed: boolean;
    reason: string | null;
    workspace_bytes: number;
    bucket_bytes: number;
    bucket_objects: number;
  };
}

async function usageRow(workspaceId: string) {
  const { data } = await adminClient()
    .from("workspace_storage_usage")
    .select("bytes_used, object_count")
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  return data;
}

describe("workspace_storage_usage counter RPCs", () => {
  it("adds bytes under the quota and refuses past it without changing the counter", async () => {
    const { workspaceId } = await newWorkspace();

    const first = await tryAdd(workspaceId, 100, 1, 150);
    expect(first.allowed).toBe(true);
    expect(first.reason).toBeNull();
    expect(Number(first.workspace_bytes)).toBe(100);

    const second = await tryAdd(workspaceId, 100, 1, 150);
    expect(second.allowed).toBe(false);
    expect(second.reason).toBe("workspace_quota");
    expect(await usageRow(workspaceId)).toEqual({ bytes_used: 100, object_count: 1 });
  });

  it("refuses with bucket_ceiling when the sum of all workspaces would pass the bucket max", async () => {
    const a = await newWorkspace();
    const b = await newWorkspace();
    const first = await tryAdd(a.workspaceId, 10, 1, BIG);
    expect(first.allowed).toBe(true);
    // Bucket max = whatever is already counted (all workspaces) + 15: a.10 fits, b.10 more does not.
    const bucketNow = Number(first.bucket_bytes);
    const second = await tryAdd(b.workspaceId, 10, 1, BIG, bucketNow + 5);
    expect(second.allowed).toBe(false);
    expect(second.reason).toBe("bucket_ceiling");
    expect((await usageRow(b.workspaceId))?.bytes_used ?? 0).toBe(0);
  });

  it("clamps subtraction at zero", async () => {
    const { workspaceId } = await newWorkspace();
    await tryAdd(workspaceId, 100, 1, BIG);
    const { error } = await adminClient().rpc("subtract_workspace_storage", {
      p_workspace_id: workspaceId,
      p_bytes: 500,
      p_objects: 5,
    });
    expect(error).toBeNull();
    expect(await usageRow(workspaceId)).toEqual({ bytes_used: 0, object_count: 0 });
  });

  it("rejects negative amounts", async () => {
    const { workspaceId } = await newWorkspace();
    await expect(tryAdd(workspaceId, -1, 0, BIG)).rejects.toBeTruthy();
  });

  it("denies Operators the RPCs and any writes, and scopes reads to their own workspace", async () => {
    const alice = await newWorkspace();
    const bob = await newWorkspace();
    await tryAdd(alice.workspaceId, 42, 1, BIG);
    await tryAdd(bob.workspaceId, 7, 1, BIG);

    const rpcAdd = await alice.op.client.rpc("try_add_workspace_storage", {
      p_workspace_id: alice.workspaceId,
      p_bytes: 1,
      p_objects: 1,
      p_quota_bytes: BIG,
      p_bucket_max_bytes: BIG,
      p_bucket_max_objects: 2_000_000_000,
    });
    expect(rpcAdd.error).not.toBeNull();
    const rpcSub = await alice.op.client.rpc("subtract_workspace_storage", {
      p_workspace_id: alice.workspaceId,
      p_bytes: 42,
      p_objects: 1,
    });
    expect(rpcSub.error).not.toBeNull();

    const own = await alice.op.client.from("workspace_storage_usage").select("bytes_used").eq("workspace_id", alice.workspaceId);
    expect(own.data).toEqual([{ bytes_used: 42 }]);
    const other = await alice.op.client.from("workspace_storage_usage").select("bytes_used").eq("workspace_id", bob.workspaceId);
    expect(other.data).toEqual([]);

    await alice.op.client.from("workspace_storage_usage").update({ bytes_used: 0 }).eq("workspace_id", alice.workspaceId);
    await alice.op.client.from("workspace_storage_usage").delete().eq("workspace_id", alice.workspaceId);
    const plant = await alice.op.client.from("workspace_storage_usage").insert({ workspace_id: alice.workspaceId, bytes_used: 0 });
    expect(plant.error).not.toBeNull();
    expect(await usageRow(alice.workspaceId)).toEqual({ bytes_used: 42, object_count: 1 });
  });

  it("is removed when the workspace is deleted", async () => {
    const { workspaceId } = await newWorkspace();
    await tryAdd(workspaceId, 5, 1, BIG);
    const del = await adminClient().from("workspaces").delete().eq("id", workspaceId);
    expect(del.error).toBeNull();
    expect(await usageRow(workspaceId)).toBeNull();
  });
});

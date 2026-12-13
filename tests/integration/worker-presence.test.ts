import { describe, it, expect } from "vitest";
import { createOperator, adminClient } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import {
  createWorkerToken,
  getWorkerPresence,
  verifyWorkerToken,
} from "@/services/worker-token-service";
import type { Db } from "@/services/errors";

describe("worker presence", () => {
  it("shows a workspace online after its token worker calls in, and no other workspace", async () => {
    const owner = await createOperator();
    const other = await createOperator();
    const { workspaceId } = await ensureWorkspace(owner.client);
    const { workspaceId: otherWorkspaceId } = await ensureWorkspace(other.client);

    expect(await getWorkerPresence(owner.client as Db, workspaceId)).toEqual({
      state: "not_seen",
      lastSeenAt: null,
    });

    const { rawToken } = await createWorkerToken(owner.client as Db, workspaceId);
    // Every worker API call verifies the token, which writes last_used_at.
    await verifyWorkerToken(adminClient() as Db, rawToken, workspaceId);

    const presence = await getWorkerPresence(owner.client as Db, workspaceId);
    expect(presence.state).toBe("online");
    expect(presence.lastSeenAt).not.toBeNull();

    expect((await getWorkerPresence(other.client as Db, otherWorkspaceId)).state).toBe(
      "not_seen"
    );
  });
});

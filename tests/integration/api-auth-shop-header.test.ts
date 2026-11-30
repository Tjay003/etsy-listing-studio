import { describe, expect, it } from "vitest";
import { createOperator } from "../helpers/operators";
import { getApiAuthContext } from "@/lib/api-auth";
import { ensureWorkspace } from "@/services/workspace-service";
import { createShopProfile } from "@/services/shop-profile-service";

async function bearerRequest(op: Awaited<ReturnType<typeof createOperator>>, shopId?: string) {
  const { data } = await op.client.auth.getSession();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${data.session!.access_token}`,
  };
  if (shopId) headers["X-Shop-Profile-Id"] = shopId;
  return new Request("http://localhost/api/x", { headers });
}

describe("getApiAuthContext with a Bearer token (extension)", () => {
  it("uses the shop named in X-Shop-Profile-Id instead of the first shop", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const second = await createShopProfile(op.client, workspaceId, { shop_name: "Second" });

    const ctx = await getApiAuthContext(await bearerRequest(op, second.id), workspaceId);
    expect(ctx.activeShopId).toBe(second.id);
  });

  it("defaults to the first shop when no header is sent", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    await createShopProfile(op.client, workspaceId, { shop_name: "Second" });

    const ctx = await getApiAuthContext(await bearerRequest(op), workspaceId);
    const { data: first } = await op.client
      .from("shop_profiles")
      .select("id")
      .order("created_at", { ascending: true })
      .limit(1)
      .single();
    expect(ctx.activeShopId).toBe(first!.id);
  });

  it("falls back to the first shop for a stale (deleted or unknown) shop id", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const first = await firstShopId(op);

    const ctx = await getApiAuthContext(
      await bearerRequest(op, "00000000-0000-4000-8000-000000000000"),
      workspaceId
    );
    expect(ctx.activeShopId).toBe(first);
  });

  it("never selects a shop from another workspace, falling back to the caller's first shop", async () => {
    const alice = await createOperator();
    const bob = await createOperator();
    const { workspaceId } = await ensureWorkspace(alice.client);
    const b = await ensureWorkspace(bob.client);
    const bobShop = await createShopProfile(bob.client, b.workspaceId, { shop_name: "Bob's" });

    const ctx = await getApiAuthContext(await bearerRequest(alice, bobShop.id), workspaceId);
    expect(ctx.activeShopId).not.toBe(bobShop.id);
    expect(ctx.activeShopId).toBe(await firstShopId(alice));
  });
});

async function firstShopId(op: Awaited<ReturnType<typeof createOperator>>) {
  const { data } = await op.client
    .from("shop_profiles")
    .select("id")
    .order("created_at", { ascending: true })
    .limit(1)
    .single();
  return data!.id as string;
}
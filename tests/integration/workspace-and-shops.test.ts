import { describe, expect, it } from "vitest";
import { adminClient, createOperator } from "../helpers/operators";
import { ensureWorkspace, getActiveContext, setCopywritingMode } from "@/services/workspace-service";
import { ConflictError } from "@/services/errors";
import {
  createShopProfile,
  deleteShopProfile,
  getShopProfile,
  listShopProfiles,
  updateShopProfile,
} from "@/services/shop-profile-service";
import { getWallet, totalAvailableCredits } from "@/services/credit-wallet-service";

describe("workspace provisioning", () => {
  it("provisions workspace, default shop profile and wallet on first login, idempotently", async () => {
    const op = await createOperator();
    const first = await ensureWorkspace(op.client);
    const second = await ensureWorkspace(op.client);
    expect(second.workspaceId).toBe(first.workspaceId);

    const ctx = await getActiveContext(op.client);
    expect(ctx.workspace.id).toBe(first.workspaceId);
    expect(ctx.shopProfiles).toHaveLength(1);
    expect(ctx.shopProfiles[0].next_item_number).toBe(1);

    const wallet = await getWallet(op.client, ctx.workspace.id);
    expect(wallet.monthly_credits_limit).toBe(0);
    expect(wallet.monthly_credits_remaining).toBe(0);
    expect(wallet.topup_credits_balance).toBe(0);
    expect(totalAvailableCredits(wallet)).toBe(0);
  });
});

describe("copywriting engine mode", () => {
  it("lets the owner switch modes and rejects other workspaces", async () => {
    const alice = await createOperator();
    const bob = await createOperator();
    const a = await ensureWorkspace(alice.client);
    await ensureWorkspace(bob.client);

    await setCopywritingMode(alice.client, a.workspaceId, "direct_api");
    expect((await getActiveContext(alice.client)).workspace.copywriting_mode).toBe("direct_api");
    await expect(setCopywritingMode(bob.client, a.workspaceId, "cli_queue")).rejects.toThrow(/not found/i);
    expect((await getActiveContext(alice.client)).workspace.copywriting_mode).toBe("direct_api");
  });
});

describe("tenant isolation", () => {
  it("never lets one operator read or mutate another workspace's records", async () => {
    const alice = await createOperator();
    const bob = await createOperator();
    const a = await ensureWorkspace(alice.client);
    const b = await ensureWorkspace(bob.client);
    expect(a.workspaceId).not.toBe(b.workspaceId);

    const aliceShops = await listShopProfiles(alice.client, a.workspaceId);
    const aliceShop = aliceShops[0];

    // Reads: bob sees nothing of alice's.
    expect(await listShopProfiles(bob.client, a.workspaceId)).toEqual([]);
    await expect(getShopProfile(bob.client, a.workspaceId, aliceShop.id)).rejects.toThrow(/not found/i);
    await expect(getWallet(bob.client, a.workspaceId)).rejects.toThrow(/not found/i);
    const ws = await bob.client.from("workspaces").select("id");
    expect(ws.data?.map((w) => w.id)).toEqual([b.workspaceId]);

    // Writes: bob cannot update, insert into, or re-home alice's data.
    await expect(
      updateShopProfile(bob.client, a.workspaceId, aliceShop.id, { shop_name: "Hijacked" }),
    ).rejects.toThrow(/not found/i);
    await expect(createShopProfile(bob.client, a.workspaceId, { shop_name: "Intruder" })).rejects.toThrow();
    const reread = await getShopProfile(alice.client, a.workspaceId, aliceShop.id);
    expect(reread.shop_name).toBe(aliceShop.shop_name);

    // Direct wallet writes are blocked even for the wallet's own tenant.
    const direct = await alice.client
      .from("credit_wallets")
      .update({ topup_credits_balance: 999999 })
      .eq("workspace_id", a.workspaceId);
    expect(direct.error).not.toBeNull();
    const w = await getWallet(alice.client, a.workspaceId);
    expect(w.topup_credits_balance).toBe(0);
  });
});

describe("shop profiles", () => {
  it("creates, edits and lists multiple profiles with all settings", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);

    const created = await createShopProfile(op.client, workspaceId, {
      shop_name: "Case Cove",
      tagline: "Cases that last",
      voice: "warm, factual",
      banned_language: "luxury, best ever",
      require_policy_footer: true,
      policy_footer: "Ships in 3 days.",
      next_item_number: 42,
      google_sheets_webhook_url: "https://script.google.com/macros/s/abc/exec",
    });
    expect(created.next_item_number).toBe(42);

    const updated = await updateShopProfile(op.client, workspaceId, created.id, { shop_name: "Case Cove II" });
    expect(updated.shop_name).toBe("Case Cove II");
    expect(updated.require_policy_footer).toBe(true);

    const all = await listShopProfiles(op.client, workspaceId);
    expect(all).toHaveLength(2);
  });

  it("refuses to delete the last Shop Profile, in the service and in the database", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const [first] = await listShopProfiles(op.client, workspaceId);
    const second = await createShopProfile(op.client, workspaceId, { shop_name: "Second" });

    await deleteShopProfile(op.client, workspaceId, second.id);
    await expect(deleteShopProfile(op.client, workspaceId, first.id)).rejects.toBeInstanceOf(ConflictError);

    // A direct delete that skips the service is stopped by the trigger.
    const direct = await op.client.from("shop_profiles").delete().eq("id", first.id);
    expect(direct.error).not.toBeNull();
    expect(await listShopProfiles(op.client, workspaceId)).toHaveLength(1);
  });

  it("still lets a whole workspace be deleted with its shops", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    const { error } = await adminClient().from("workspaces").delete().eq("id", workspaceId);
    expect(error).toBeNull();
    const { data } = await adminClient().from("shop_profiles").select("id").eq("workspace_id", workspaceId);
    expect(data).toEqual([]);
  });

  it("ensure_workspace recreates a default Shop Profile for a workspace that has none", async () => {
    const op = await createOperator();
    const admin = adminClient();
    const { data: ws, error } = await admin
      .from("workspaces")
      .insert({ name: "Shopless", owner_id: op.id })
      .select("id")
      .single();
    expect(error).toBeNull();
    await admin.from("workspace_members").insert({ workspace_id: ws!.id, user_id: op.id, role: "owner" });

    const ctx = await getActiveContext(op.client);
    expect(ctx.workspace.id).toBe(ws!.id);
    expect(ctx.shopProfiles).toHaveLength(1);
  });

  it("rejects an invalid Sheets webhook URL and item number", async () => {
    const op = await createOperator();
    const { workspaceId } = await ensureWorkspace(op.client);
    await expect(
      createShopProfile(op.client, workspaceId, { shop_name: "x", google_sheets_webhook_url: "javascript:alert(1)" }),
    ).rejects.toThrow(/webhook/i);
    await expect(
      createShopProfile(op.client, workspaceId, { shop_name: "x", next_item_number: 0 }),
    ).rejects.toThrow();
  });
});

import { describe, expect, it } from "vitest";
import { createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import {
  adminAdjustCredits,
  deductCredits,
  getWallet,
  listLedger,
  reserveCredits,
  settleReservation,
  settleUsageCredits,
  topUpCredits,
  totalAvailableCredits,
  InsufficientCreditsError,
} from "@/services/credit-wallet-service";
import { adminClient } from "../helpers/operators";

async function setup() {
  const op = await createOperator();
  const { workspaceId } = await ensureWorkspace(op.client);
  return { op, workspaceId };
}

describe("credit wallet", () => {
  it("consumes monthly credits before top-up credits", async () => {
    const { op, workspaceId } = await setup();
    const start = await getWallet(op.client, workspaceId);
    await topUpCredits(adminClient(), workspaceId, 500);

    // Spend more than the remaining monthly allowance so it spills into top-up.
    const cost = start.monthly_credits_remaining + 10;
    const after = await deductCredits(op.client, workspaceId, {
      amount: cost,
      actionType: "scene_generation",
      provider: "openai-gpt-image",
      estimatedUsdCost: 0.041,
    });
    expect(after.monthly_credits_remaining).toBe(0);
    expect(after.topup_credits_balance).toBe(490);

    const ledger = await listLedger(op.client, workspaceId);
    const spend = ledger.find((l) => l.action_type === "scene_generation")!;
    expect(spend.credits_delta).toBe(-cost);
    expect(spend.operator_id).toBe(op.id);
    expect(spend.provider).toBe("openai-gpt-image");
    expect(Number(spend.estimated_usd_cost)).toBeCloseTo(0.041);
  });

  it("only draws monthly credits when they suffice", async () => {
    const { op, workspaceId } = await setup();
    await adminClient()
      .from("credit_wallets")
      .update({ monthly_credits_remaining: 500, monthly_credits_limit: 500 })
      .eq("workspace_id", workspaceId);

    const start = await getWallet(op.client, workspaceId);
    await topUpCredits(adminClient(), workspaceId, 500);
    const after = await deductCredits(op.client, workspaceId, { amount: 4, actionType: "scene_generation" });
    expect(after.monthly_credits_remaining).toBe(start.monthly_credits_remaining - 4);
    expect(after.topup_credits_balance).toBe(500);
  });

  it("rejects deductions when total credits are insufficient and changes nothing", async () => {
    const { op, workspaceId } = await setup();
    const start = await getWallet(op.client, workspaceId);
    const total = totalAvailableCredits(start);
    await expect(
      deductCredits(op.client, workspaceId, { amount: total + 1, actionType: "vision_copywriting" }),
    ).rejects.toBeInstanceOf(InsufficientCreditsError);
    const after = await getWallet(op.client, workspaceId);
    expect(after).toMatchObject({
      monthly_credits_remaining: start.monthly_credits_remaining,
      topup_credits_balance: 0,
    });
    const ledger = await listLedger(op.client, workspaceId);
    expect(ledger.some((l) => l.action_type === "vision_copywriting")).toBe(false);
  });

  it("is atomic under concurrent deductions (never overspends)", async () => {
    const { op, workspaceId } = await setup();
    await topUpCredits(adminClient(), workspaceId, 500);
    const start = await getWallet(op.client, workspaceId);
    const total = totalAvailableCredits(start);
    const each = Math.ceil(total / 3) + 1; // only two of five can succeed... at most floor(total/each)
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        deductCredits(op.client, workspaceId, { amount: each, actionType: "scene_generation" }),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    expect(ok).toBe(Math.floor(total / each));
    const after = await getWallet(op.client, workspaceId);
    expect(totalAvailableCredits(after)).toBe(total - ok * each);
  });

  it("tops up atomically via service_role, records a credit_topup ledger entry, and rejects unknown packages", async () => {
    const { op, workspaceId } = await setup();
    const before = await getWallet(op.client, workspaceId);
    const after = await topUpCredits(adminClient(), workspaceId, 2000);
    expect(after.topup_credits_balance).toBe(2000);
    expect(after.monthly_credits_remaining).toBe(before.monthly_credits_remaining);

    const ledger = await listLedger(op.client, workspaceId);
    const topup = ledger.find((l) => l.action_type === "credit_topup")!;
    expect(topup.credits_delta).toBe(2000);

    await expect(topUpCredits(adminClient(), workspaceId, 7 as never)).rejects.toThrow();
  });

  it("blocks authenticated operators from self-topping up or passing non-zero allowance to ensure_workspace", async () => {
    const op = await createOperator();
    const { data: wsId, error } = await op.client.rpc("ensure_workspace", {
      p_default_shop_name: "Exploit Attempt",
      p_monthly_allowance: 999999,
    });
    expect(error).toBeNull();
    const workspaceId = wsId as string;

    const initial = await getWallet(op.client, workspaceId);
    expect(totalAvailableCredits(initial)).toBe(0);

    await expect(topUpCredits(op.client, workspaceId, 10000)).rejects.toThrow();
    const after = await getWallet(op.client, workspaceId);
    expect(totalAvailableCredits(after)).toBe(0);
  });

  it("does not let an operator deduct from or top up another workspace", async () => {
    const a = await setup();
    const b = await setup();
    await expect(
      deductCredits(b.op.client, a.workspaceId, { amount: 1, actionType: "scene_generation" }),
    ).rejects.toThrow(/not found/i);
    await expect(topUpCredits(b.op.client, a.workspaceId, 500)).rejects.toThrow(/permission denied/i);
    const w = await getWallet(a.op.client, a.workspaceId);
    expect(w.topup_credits_balance).toBe(0);
  });

  it("keeps the ledger immutable", async () => {
    const { op, workspaceId } = await setup();
    await topUpCredits(adminClient(), workspaceId, 500);
    const [entry] = await listLedger(op.client, workspaceId);

    const viaOperator = await op.client.from("credit_ledger").update({ credits_delta: 1 }).eq("id", entry.id);
    expect(viaOperator.error ?? viaOperator.data).toBeTruthy();

    const viaAdmin = await adminClient().from("credit_ledger").delete().eq("id", entry.id);
    expect(viaAdmin.error?.message).toMatch(/immutable/);
  });

  it("provisions new workspaces with 0 credits by default", async () => {
    const { op, workspaceId } = await setup();
    const w = await getWallet(op.client, workspaceId);
    expect(w.monthly_credits_limit).toBe(0);
    expect(w.monthly_credits_remaining).toBe(0);
    expect(w.topup_credits_balance).toBe(0);
  });

  it("settles usage credits atomically and clamps at 0 while logging full USD cost", async () => {
    const { op, workspaceId } = await setup();
    await adminAdjustCredits(adminClient(), workspaceId, {
      creditsDelta: 5,
      reason: "Starter trial grant",
      adminEmail: "admin@studio.local",
    });

    const settled = await settleUsageCredits(op.client, workspaceId, {
      amount: 12,
      actionType: "vision_copywriting",
      provider: "gemini-2.5-flash",
      estimatedUsdCost: 0.012,
      metadata: { prompt_tokens: 1500, output_tokens: 400 },
    });

    expect(settled.monthly_credits_remaining).toBe(0);
    expect(settled.topup_credits_balance).toBe(0);
    expect(settled.actual_deducted).toBe(5);
    expect(settled.clamped).toBe(true);

    const ledger = await listLedger(op.client, workspaceId);
    const usageRow = ledger.find((l) => l.action_type === "vision_copywriting")!;
    expect(usageRow.credits_delta).toBe(-5);
    expect(Number(usageRow.estimated_usd_cost)).toBeCloseTo(0.012);
    expect(usageRow.metadata).toMatchObject({
      requested_credits: 12,
      actual_deducted: 5,
      clamped: true,
    });
  });

  describe("credit reservations", () => {
    async function funded(credits: number) {
      const ctx = await setup();
      await adminAdjustCredits(adminClient(), ctx.workspaceId, {
        creditsDelta: credits,
        reason: "Reservation test grant",
        adminEmail: "admin@studio.local",
      });
      return ctx;
    }

    it("holds reserved credits so a second reservation cannot exceed the unreserved balance", async () => {
      const { op, workspaceId } = await funded(10);
      await reserveCredits(op.client, workspaceId, { credits: 7, actionType: "vision_copywriting" });
      await expect(
        reserveCredits(op.client, workspaceId, { credits: 4, actionType: "vision_copywriting" })
      ).rejects.toBeInstanceOf(InsufficientCreditsError);
      // Reserving alone deducts nothing.
      expect(totalAvailableCredits(await getWallet(op.client, workspaceId))).toBe(10);
    });

    it("settles the actual amount with the settle_usage_credits ledger shape and frees the rest", async () => {
      const { op, workspaceId } = await funded(10);
      const id = await reserveCredits(op.client, workspaceId, { credits: 8, actionType: "vision_copywriting" });
      const settled = await settleReservation(adminClient(), id, {
        actualCredits: 3,
        provider: "gemini-2.5-flash",
        estimatedUsdCost: 0.003,
        metadata: { kind: "test" },
      });
      expect(settled).toMatchObject({ actual_deducted: 3, clamped: false, topup_credits_balance: 7 });

      const ledger = await listLedger(op.client, workspaceId);
      const row = ledger.find((l) => l.action_type === "vision_copywriting")!;
      expect(row.credits_delta).toBe(-3);
      expect(row.operator_id).toBe(op.id);
      expect(Number(row.estimated_usd_cost)).toBeCloseTo(0.003);
      expect(row.metadata).toMatchObject({ kind: "test", requested_credits: 3, actual_deducted: 3, reservation_id: id });

      // The 5 unused reserved credits are spendable again.
      await expect(
        reserveCredits(op.client, workspaceId, { credits: 7, actionType: "scene_generation" })
      ).resolves.toBeTypeOf("string");
      // A reservation settles once.
      await expect(settleReservation(adminClient(), id, { actualCredits: 1 })).rejects.toThrow(/already settled/);
    });

    it("releases at 0 credits without a ledger row", async () => {
      const { op, workspaceId } = await funded(10);
      const id = await reserveCredits(op.client, workspaceId, { credits: 10, actionType: "scene_generation" });
      await settleReservation(adminClient(), id, { actualCredits: 0 });
      expect(totalAvailableCredits(await getWallet(op.client, workspaceId))).toBe(10);
      const ledger = await listLedger(op.client, workspaceId);
      expect(ledger.some((l) => l.action_type === "scene_generation")).toBe(false);
    });

    it("never charges an overrun out of credits another in-flight call has reserved", async () => {
      const { op, workspaceId } = await funded(10);
      const first = await reserveCredits(op.client, workspaceId, { credits: 4, actionType: "vision_copywriting" });
      await reserveCredits(op.client, workspaceId, { credits: 6, actionType: "vision_copywriting" });
      const settled = await settleReservation(adminClient(), first, { actualCredits: 9 });
      expect(settled).toMatchObject({ actual_deducted: 4, clamped: true });
      expect(totalAvailableCredits(await getWallet(op.client, workspaceId))).toBe(6);
    });

    it("stops counting reservations older than 10 minutes", async () => {
      const { op, workspaceId } = await funded(10);
      const id = await reserveCredits(op.client, workspaceId, { credits: 10, actionType: "scene_generation" });
      await adminClient()
        .from("credit_reservations")
        .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
        .eq("id", id);
      await expect(
        reserveCredits(op.client, workspaceId, { credits: 10, actionType: "scene_generation" })
      ).resolves.toBeTypeOf("string");
    });

    it("does not let an operator reserve against or settle another workspace's reservation", async () => {
      const a = await funded(10);
      const b = await setup();
      await expect(
        reserveCredits(b.op.client, a.workspaceId, { credits: 1, actionType: "scene_generation" })
      ).rejects.toThrow(/not found/i);
      const id = await reserveCredits(a.op.client, a.workspaceId, { credits: 1, actionType: "scene_generation" });
      await expect(settleReservation(b.op.client, id, { actualCredits: 1 })).rejects.toThrow();
      const { data } = await b.op.client.from("credit_reservations").select("id").eq("id", id);
      expect(data).toEqual([]);
    });

    it("does not let a member settle or release their own workspace's reservation (server only)", async () => {
      const { op, workspaceId } = await funded(10);
      const id = await reserveCredits(op.client, workspaceId, { credits: 8, actionType: "vision_copywriting" });
      // A member releasing the hold mid-call would make the server's later settle a no-op.
      await expect(settleReservation(op.client, id, { actualCredits: 0 })).rejects.toThrow();
      const { data: row } = await adminClient()
        .from("credit_reservations")
        .select("settled_at")
        .eq("id", id)
        .single();
      expect(row?.settled_at).toBeNull();

      const settled = await settleReservation(adminClient(), id, { actualCredits: 5 });
      expect(settled).toMatchObject({ actual_deducted: 5 });
      expect(totalAvailableCredits(await getWallet(op.client, workspaceId))).toBe(5);
    });

    it("still charges a settle that arrives after the reservation was released", async () => {
      const { op, workspaceId } = await funded(10);
      const id = await reserveCredits(op.client, workspaceId, { credits: 4, actionType: "vision_copywriting" });
      await settleReservation(adminClient(), id, { actualCredits: 0 });
      const late = await settleReservation(adminClient(), id, { actualCredits: 3 });
      expect(late).toMatchObject({ actual_deducted: 3, clamped: false });
      expect(totalAvailableCredits(await getWallet(op.client, workspaceId))).toBe(7);

      const ledger = await listLedger(op.client, workspaceId);
      const row = ledger.find((l) => l.action_type === "vision_copywriting")!;
      expect(row.operator_id).toBe(op.id);
      expect(row.metadata).toMatchObject({ reservation_id: id, late_settle: true });

      // A charged reservation is never charged twice.
      await expect(settleReservation(adminClient(), id, { actualCredits: 3 })).rejects.toThrow(/already settled/);
    });
  });

  it("allows service_role adminAdjustCredits with required reason and blocks authenticated operators", async () => {
    const { op, workspaceId } = await setup();

    // Non-service_role cannot call admin_adjust_credits
    await expect(
      adminAdjustCredits(op.client, workspaceId, {
        creditsDelta: 1000,
        reason: "Self-grant attempt",
        adminEmail: "op@studio.local",
      }),
    ).rejects.toThrow();

    // Empty reason is rejected
    await expect(
      adminAdjustCredits(adminClient(), workspaceId, {
        creditsDelta: 1000,
        reason: "   ",
        adminEmail: "admin@studio.local",
      }),
    ).rejects.toThrow(/reason/i);

    // Valid grant + partial deduction clamped to 0
    const granted = await adminAdjustCredits(adminClient(), workspaceId, {
      creditsDelta: 1000,
      reason: "Beta tester $1 grant",
      adminEmail: "admin@studio.local",
    });
    expect(granted.topup_credits_balance).toBe(1000);
    expect(granted.applied_delta).toBe(1000);

    const deducted = await adminAdjustCredits(adminClient(), workspaceId, {
      creditsDelta: -1500,
      reason: "Revoke remaining credits",
      adminEmail: "admin@studio.local",
    });
    expect(deducted.topup_credits_balance).toBe(0);
    expect(deducted.applied_delta).toBe(-1000);
  });
});

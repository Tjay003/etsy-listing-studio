import { describe, expect, it } from "vitest";
import { createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import {
  deductCredits,
  getWallet,
  listLedger,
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
    await topUpCredits(op.client, workspaceId, 500);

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
    const start = await getWallet(op.client, workspaceId);
    await topUpCredits(op.client, workspaceId, 500);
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

  it("tops up atomically, records a credit_topup ledger entry, and rejects unknown packages", async () => {
    const { op, workspaceId } = await setup();
    const before = await getWallet(op.client, workspaceId);
    const after = await topUpCredits(op.client, workspaceId, 2000);
    expect(after.topup_credits_balance).toBe(2000);
    expect(after.monthly_credits_remaining).toBe(before.monthly_credits_remaining);

    const ledger = await listLedger(op.client, workspaceId);
    const topup = ledger.find((l) => l.action_type === "credit_topup")!;
    expect(topup.credits_delta).toBe(2000);

    await expect(topUpCredits(op.client, workspaceId, 7 as never)).rejects.toThrow();
  });

  it("does not let an operator deduct from or top up another workspace", async () => {
    const a = await setup();
    const b = await setup();
    await expect(
      deductCredits(b.op.client, a.workspaceId, { amount: 1, actionType: "scene_generation" }),
    ).rejects.toThrow(/not found/i);
    await expect(topUpCredits(b.op.client, a.workspaceId, 500)).rejects.toThrow(/not found/i);
    const w = await getWallet(a.op.client, a.workspaceId);
    expect(w.topup_credits_balance).toBe(0);
  });

  it("keeps the ledger immutable", async () => {
    const { op, workspaceId } = await setup();
    await topUpCredits(op.client, workspaceId, 500);
    const [entry] = await listLedger(op.client, workspaceId);

    const viaOperator = await op.client.from("credit_ledger").update({ credits_delta: 1 }).eq("id", entry.id);
    expect(viaOperator.error ?? viaOperator.data).toBeTruthy();

    const viaAdmin = await adminClient().from("credit_ledger").delete().eq("id", entry.id);
    expect(viaAdmin.error?.message).toMatch(/immutable/);
  });
});

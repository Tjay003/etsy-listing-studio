import type { LedgerEntry } from "@/services/credit-wallet-service";

const LABELS: Record<LedgerEntry["action_type"], string> = {
  scene_generation: "Scene generation",
  vision_copywriting: "Vision copywriting",
  credit_topup: "Credit top-up",
  monthly_reset: "Monthly reset",
  admin_adjustment: "Admin credit grant",
  credit_refund: "Credit refund",
};

export function actionLabel(entry: Pick<LedgerEntry, "action_type">) {
  return LABELS[entry.action_type];
}

export function formatDelta(delta: number) {
  const n = Math.abs(delta).toLocaleString("en-US");
  return delta > 0 ? `+${n}` : delta < 0 ? `−${n}` : "0";
}

/** Credits spent (positive number) by usage entries only; top-ups and resets are excluded. */
export function creditsSpent(entries: Pick<LedgerEntry, "action_type" | "credits_delta">[]) {
  return entries
    .filter((e) => e.action_type === "scene_generation" || e.action_type === "vision_copywriting")
    .reduce((sum, e) => sum - e.credits_delta, 0);
}

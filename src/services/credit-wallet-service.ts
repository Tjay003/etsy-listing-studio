import { type Db, InsufficientCreditsError, NotFoundError } from "./errors";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { Json } from "@/lib/database.types";

export { InsufficientCreditsError };

export const TOPUP_PACKAGES = [500, 2000, 10000] as const;
export type TopUpPackage = (typeof TOPUP_PACKAGES)[number];

export interface CreditWallet {
  workspace_id: string;
  monthly_credits_remaining: number;
  monthly_credits_limit: number;
  topup_credits_balance: number;
  billing_cycle_anchor: string;
  updated_at: string;
}

export type LedgerActionType =
  | "scene_generation"
  | "vision_copywriting"
  | "credit_topup"
  | "monthly_reset"
  | "admin_adjustment"
  | "credit_refund";

export interface LedgerEntry {
  id: string;
  workspace_id: string;
  operator_id: string | null;
  product_id: string | null;
  action_type: LedgerActionType;
  provider: string | null;
  credits_delta: number;
  estimated_usd_cost: number | string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface Balances {
  monthly_credits_remaining: number;
  topup_credits_balance: number;
}

export interface SettleResult extends Balances {
  actual_deducted: number;
  clamped: boolean;
}

export interface AdminAdjustResult extends Balances {
  applied_delta: number;
  ledger_id: string;
}

export interface DeductInput {
  amount: number;
  actionType: "scene_generation" | "vision_copywriting";
  provider?: string;
  productId?: string;
  estimatedUsdCost?: number;
  metadata?: Record<string, unknown>;
}

export interface AdminAdjustInput {
  creditsDelta: number;
  reason: string;
  adminEmail: string;
  metadata?: Record<string, unknown>;
}

/** Credits an operator can spend right now: monthly allowance plus never-expiring top-ups. */
export function totalAvailableCredits(w: Pick<CreditWallet, "monthly_credits_remaining" | "topup_credits_balance">) {
  return w.monthly_credits_remaining + w.topup_credits_balance;
}

export async function getWallet(db: Db, workspaceId: string): Promise<CreditWallet> {
  const { data, error } = await db.from("credit_wallets").select("*").eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new NotFoundError("Workspace");
  return data as CreditWallet;
}

export async function listLedger(db: Db, workspaceId: string, limit = 100): Promise<LedgerEntry[]> {
  const { data, error } = await db
    .from("credit_ledger")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data as LedgerEntry[];
}

function toBalances(data: unknown): Balances {
  const row = (Array.isArray(data) ? data[0] : data) as Balances;
  return {
    monthly_credits_remaining: row.monthly_credits_remaining,
    topup_credits_balance: row.topup_credits_balance,
  };
}

function mapRpcError(error: { message: string; code?: string }): Error {
  if (/insufficient credits/i.test(error.message)) return new InsufficientCreditsError();
  if (/workspace not found/i.test(error.message)) return new NotFoundError("Workspace");
  return new Error(error.message);
}

/** Atomically spends credits (monthly first, then top-up) and appends a ledger entry. */
export async function deductCredits(db: Db, workspaceId: string, input: DeductInput): Promise<Balances> {
  const { data, error } = await db.rpc("deduct_credits", {
    p_workspace_id: workspaceId,
    p_amount: input.amount,
    p_action_type: input.actionType,
    p_provider: input.provider ?? undefined,
    p_product_id: input.productId ?? undefined,
    p_estimated_usd_cost: input.estimatedUsdCost ?? 0,
    p_metadata: (input.metadata ?? {}) as Json,
  });
  if (error) throw mapRpcError(error);
  return toBalances(data);
}

/** Atomically adds a top-up package to the non-expiring balance and records a `credit_topup` entry. */
export async function topUpCredits(db: Db, workspaceId: string, credits: TopUpPackage): Promise<Balances> {
  const { data, error } = await db.rpc("topup_credits", { p_workspace_id: workspaceId, p_credits: credits });
  if (error) throw mapRpcError(error);
  return toBalances(data);
}

/** Post-call atomic settlement: deducts monthly first then top-up, clamping at 0 while logging full USD cost. */
export async function settleUsageCredits(db: Db, workspaceId: string, input: DeductInput): Promise<SettleResult> {
  const { data, error } = await db.rpc("settle_usage_credits", {
    p_workspace_id: workspaceId,
    p_credits: input.amount,
    p_action_type: input.actionType,
    p_provider: input.provider ?? undefined,
    p_product_id: input.productId ?? undefined,
    p_estimated_usd_cost: input.estimatedUsdCost ?? 0,
    p_metadata: (input.metadata ?? {}) as Json,
  });
  if (error) throw mapRpcError(error);
  const row = (Array.isArray(data) ? data[0] : data) as SettleResult;
  return {
    monthly_credits_remaining: row.monthly_credits_remaining,
    topup_credits_balance: row.topup_credits_balance,
    actual_deducted: row.actual_deducted,
    clamped: Boolean(row.clamped),
  };
}

export interface ReserveInput {
  credits: number;
  actionType: "scene_generation" | "vision_copywriting";
}

export interface SettleReservationInput {
  actualCredits: number;
  provider?: string;
  productId?: string;
  estimatedUsdCost?: number;
  metadata?: Record<string, unknown>;
}

/**
 * Holds `credits` against the Credit Wallet before a paid AI call. Throws
 * InsufficientCreditsError when the unreserved balance is too small. The hold
 * lapses after 10 minutes if never settled.
 */
export async function reserveCredits(db: Db, workspaceId: string, input: ReserveInput): Promise<string> {
  const { data, error } = await db.rpc("reserve_credits", {
    p_workspace_id: workspaceId,
    p_credits: Math.max(1, Math.ceil(input.credits)),
    p_action_type: input.actionType,
  });
  if (error) throw mapRpcError(error);
  return data as string;
}

let settlementDbOverride: Db | null = null;
let settlementDb: Db | null = null;

/** Test seam: route reservation settlement through `db` (null restores the service client). */
export function setCreditSettlementDbForTesting(db: Db | null): void {
  settlementDbOverride = db;
}

/**
 * `settle_reservation` is service_role only, so a member can never release a
 * hold while the server is still making the paid call. The server settles
 * with this client.
 */
export function getCreditSettlementDb(): Db {
  if (settlementDbOverride) return settlementDbOverride;
  settlementDb ??= createServiceRoleClient();
  return settlementDb;
}

/**
 * Deducts the actual cost (0 = just release) and closes the reservation.
 * `db` must be a service_role client (see `getCreditSettlementDb`). A
 * reservation that was released at 0 can still be charged; one that was
 * already charged throws `reservation already settled`.
 */
export async function settleReservation(
  db: Db,
  reservationId: string,
  input: SettleReservationInput
): Promise<SettleResult> {
  const { data, error } = await db.rpc("settle_reservation", {
    p_reservation_id: reservationId,
    p_actual_credits: Math.max(0, Math.ceil(input.actualCredits)),
    p_provider: input.provider ?? undefined,
    p_product_id: input.productId ?? undefined,
    p_estimated_usd_cost: input.estimatedUsdCost ?? 0,
    p_metadata: (input.metadata ?? {}) as Json,
  });
  if (error) throw mapRpcError(error);
  const row = (Array.isArray(data) ? data[0] : data) as SettleResult;
  return {
    monthly_credits_remaining: row.monthly_credits_remaining,
    topup_credits_balance: row.topup_credits_balance,
    actual_deducted: row.actual_deducted,
    clamped: Boolean(row.clamped),
  };
}

/** Best-effort release of a reservation after a failed call; never throws. */
export async function releaseReservation(reservationId: string): Promise<void> {
  try {
    await settleReservation(getCreditSettlementDb(), reservationId, { actualCredits: 0 });
  } catch (err) {
    console.error(`[credits] could not release reservation ${reservationId}:`, err);
  }
}

/** Platform Admin grant or adjustment (requires service_role DB client and non-empty reason). */
export async function adminAdjustCredits(
  serviceDb: Db,
  workspaceId: string,
  input: AdminAdjustInput
): Promise<AdminAdjustResult> {
  const { data, error } = await serviceDb.rpc("admin_adjust_credits", {
    p_workspace_id: workspaceId,
    p_credits_delta: input.creditsDelta,
    p_reason: input.reason,
    p_admin_email: input.adminEmail,
    p_metadata: (input.metadata ?? {}) as Json,
  });
  if (error) throw mapRpcError(error);
  const row = (Array.isArray(data) ? data[0] : data) as AdminAdjustResult;
  return {
    monthly_credits_remaining: row.monthly_credits_remaining,
    topup_credits_balance: row.topup_credits_balance,
    applied_delta: row.applied_delta,
    ledger_id: row.ledger_id,
  };
}

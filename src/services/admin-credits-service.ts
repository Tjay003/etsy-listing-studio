import type { SupabaseClient } from "@supabase/supabase-js";
import { getMonthlyApiBudgetUsd } from "@/lib/admin-auth";
import {
  adminAdjustCredits,
  listLedger,
  totalAvailableCredits,
  type AdminAdjustResult,
  type LedgerEntry,
} from "./credit-wallet-service";

export interface AdminSummary {
  monthStartIso: string;
  monthlyUsdSpent: number;
  monthlyBudgetUsd: number;
  totalCreditsOutstanding: number;
  monthlyCloudRuns: number;
}

export interface AdminWorkspaceRow {
  workspaceId: string;
  workspaceName: string;
  ownerId: string;
  ownerEmail: string | null;
  discordUsername: string | null;
  discordAvatarUrl: string | null;
  creditsRemaining: number;
  totalCloudRuns: number;
  totalUsdSpent: number;
  lastActivityAt: string | null;
  createdAt: string;
}

const CLOUD_ACTION_TYPES = new Set(["vision_copywriting", "scene_generation"]);

export function currentUtcMonthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export async function getAdminSummary(serviceDb: SupabaseClient): Promise<AdminSummary> {
  const monthStartIso = currentUtcMonthStartIso();

  const [{ data: wallets, error: wErr }, { data: ledgerRows, error: lErr }] =
    await Promise.all([
      serviceDb
        .from("credit_wallets")
        .select("monthly_credits_remaining, topup_credits_balance"),
      serviceDb
        .from("credit_ledger")
        .select("action_type, estimated_usd_cost, created_at")
        .gte("created_at", monthStartIso),
    ]);

  if (wErr) throw new Error(wErr.message);
  if (lErr) throw new Error(lErr.message);

  const totalCreditsOutstanding = (wallets ?? []).reduce(
    (sum, w) => sum + totalAvailableCredits(w as any),
    0
  );

  let monthlyUsdSpent = 0;
  let monthlyCloudRuns = 0;
  for (const row of ledgerRows ?? []) {
    if (CLOUD_ACTION_TYPES.has((row as any).action_type)) {
      monthlyCloudRuns += 1;
      monthlyUsdSpent += Number((row as any).estimated_usd_cost ?? 0);
    }
  }

  return {
    monthStartIso,
    monthlyUsdSpent: Number(monthlyUsdSpent.toFixed(4)),
    monthlyBudgetUsd: getMonthlyApiBudgetUsd(),
    totalCreditsOutstanding,
    monthlyCloudRuns,
  };
}

export async function listAdminWorkspaces(
  serviceDb: SupabaseClient,
  searchQuery?: string
): Promise<AdminWorkspaceRow[]> {
  const [
    { data: workspaces, error: wsErr },
    { data: wallets, error: wErr },
    { data: profiles, error: pErr },
    { data: ledgerRows, error: lErr },
    usersResult,
  ] = await Promise.all([
    serviceDb
      .from("workspaces")
      .select("id, name, owner_id, created_at")
      .order("created_at", { ascending: false }),
    serviceDb
      .from("credit_wallets")
      .select("workspace_id, monthly_credits_remaining, topup_credits_balance"),
    serviceDb
      .from("user_profiles")
      .select("user_id, discord_username, discord_avatar_url"),
    serviceDb
      .from("credit_ledger")
      .select("workspace_id, action_type, estimated_usd_cost, created_at"),
    serviceDb.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  if (wsErr) throw new Error(wsErr.message);
  if (wErr) throw new Error(wErr.message);
  if (pErr) throw new Error(pErr.message);
  if (lErr) throw new Error(lErr.message);
  if (usersResult.error) throw new Error(usersResult.error.message);

  const walletByWs = new Map<string, { monthly_credits_remaining: number; topup_credits_balance: number }>();
  for (const w of wallets ?? []) {
    walletByWs.set((w as any).workspace_id, w as any);
  }

  const profileByUser = new Map<string, { discord_username: string | null; discord_avatar_url: string | null }>();
  for (const p of profiles ?? []) {
    profileByUser.set((p as any).user_id, p as any);
  }

  const emailByUser = new Map<string, string>();
  for (const u of usersResult.data?.users ?? []) {
    if (u.email) emailByUser.set(u.id, u.email);
  }

  const statsByWs = new Map<
    string,
    { runs: number; usd: number; lastActivityAt: string | null }
  >();
  for (const entry of ledgerRows ?? []) {
    const row = entry as any;
    const prev = statsByWs.get(row.workspace_id) ?? {
      runs: 0,
      usd: 0,
      lastActivityAt: null,
    };
    if (CLOUD_ACTION_TYPES.has(row.action_type)) {
      prev.runs += 1;
      prev.usd += Number(row.estimated_usd_cost ?? 0);
    }
    if (!prev.lastActivityAt || row.created_at > prev.lastActivityAt) {
      prev.lastActivityAt = row.created_at;
    }
    statsByWs.set(row.workspace_id, prev);
  }

  const rows: AdminWorkspaceRow[] = (workspaces ?? []).map((ws: any) => {
    const wallet = walletByWs.get(ws.id) ?? {
      monthly_credits_remaining: 0,
      topup_credits_balance: 0,
    };
    const profile = profileByUser.get(ws.owner_id);
    const stats = statsByWs.get(ws.id);

    return {
      workspaceId: ws.id,
      workspaceName: ws.name,
      ownerId: ws.owner_id,
      ownerEmail: emailByUser.get(ws.owner_id) ?? null,
      discordUsername: profile?.discord_username ?? null,
      discordAvatarUrl: profile?.discord_avatar_url ?? null,
      creditsRemaining: totalAvailableCredits(wallet),
      totalCloudRuns: stats?.runs ?? 0,
      totalUsdSpent: Number((stats?.usd ?? 0).toFixed(4)),
      lastActivityAt: stats?.lastActivityAt ?? ws.created_at ?? null,
      createdAt: ws.created_at,
    };
  });

  const q = searchQuery?.trim().toLowerCase();
  if (!q) return rows;

  return rows.filter((r) => {
    return (
      r.workspaceName.toLowerCase().includes(q) ||
      (r.ownerEmail?.toLowerCase().includes(q) ?? false) ||
      (r.discordUsername?.toLowerCase().includes(q) ?? false) ||
      r.workspaceId.toLowerCase().includes(q)
    );
  });
}

export async function grantOrAdjustWorkspaceCredits(
  serviceDb: SupabaseClient,
  params: {
    workspaceId: string;
    creditsDelta: number;
    reason: string;
    adminEmail: string;
  }
): Promise<AdminAdjustResult> {
  return adminAdjustCredits(serviceDb, params.workspaceId, {
    creditsDelta: params.creditsDelta,
    reason: params.reason,
    adminEmail: params.adminEmail,
  });
}

export async function getWorkspaceAdminLedger(
  serviceDb: SupabaseClient,
  workspaceId: string,
  limit = 100
): Promise<LedgerEntry[]> {
  return listLedger(serviceDb, workspaceId, limit);
}

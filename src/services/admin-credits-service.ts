import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getMonthlyApiBudgetUsd } from "@/lib/admin-auth";
import { getBucketLimits, getWorkspaceQuotaBytes } from "@/lib/storage-limits";
import {
  adminAdjustCredits,
  listLedger,
  type AdminAdjustResult,
  type LedgerEntry,
} from "./credit-wallet-service";

export interface AdminSummary {
  monthStartIso: string;
  workspaceCount: number;
  monthlyUsdSpent: number;
  monthlyBudgetUsd: number;
  totalCreditsOutstanding: number;
  monthlyCloudRuns: number;
  bucketBytesUsed: number;
  bucketObjectCount: number;
  bucketMaxBytes: number;
  bucketMaxObjects: number;
  workspaceQuotaBytes: number;
  /** Latest `reconciled_at` across all Workspaces; null before the first reconcile. */
  storageReconciledAt: string | null;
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
  storageBytesUsed: number;
  storageObjectCount: number;
  storageReconciledAt: string | null;
}

/** Rows per page in the Platform Admin workspace table. */
export const ADMIN_PAGE_SIZE = 25;

export function currentUtcMonthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export async function getAdminSummary(serviceDb: SupabaseClient): Promise<AdminSummary> {
  const monthStartIso = currentUtcMonthStartIso();
  const { data, error } = await serviceDb
    .rpc("admin_summary", { p_month_start: monthStartIso })
    .single<Database["public"]["Functions"]["admin_summary"]["Returns"][number]>();
  if (error) throw new Error(error.message);
  const bucketLimits = getBucketLimits();

  return {
    monthStartIso,
    workspaceCount: data.workspace_count,
    monthlyUsdSpent: data.monthly_usd_spent,
    monthlyBudgetUsd: getMonthlyApiBudgetUsd(),
    totalCreditsOutstanding: data.credits_outstanding,
    monthlyCloudRuns: data.monthly_cloud_runs,
    bucketBytesUsed: data.bucket_bytes,
    bucketObjectCount: data.bucket_objects,
    bucketMaxBytes: bucketLimits.maxBytes,
    bucketMaxObjects: bucketLimits.maxObjects,
    workspaceQuotaBytes: getWorkspaceQuotaBytes(),
    storageReconciledAt: data.storage_reconciled_at,
  };
}

/** One page (from 1), newest Workspace first. `total` counts every match, not just this page. */
export async function listAdminWorkspaces(
  serviceDb: SupabaseClient,
  { query = "", page = 1, pageSize = ADMIN_PAGE_SIZE }: { query?: string; page?: number; pageSize?: number } = {}
): Promise<{ rows: AdminWorkspaceRow[]; total: number }> {
  const { data, error } = await serviceDb.rpc("admin_list_workspaces", {
    p_query: query,
    p_limit: pageSize,
    p_offset: (page - 1) * pageSize,
  });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Database["public"]["Functions"]["admin_list_workspaces"]["Returns"];

  return {
    total: rows[0]?.total_count ?? 0,
    rows: rows.map((r) => ({
      workspaceId: r.workspace_id,
      workspaceName: r.workspace_name,
      ownerId: r.owner_id,
      ownerEmail: r.owner_email,
      discordUsername: r.discord_username,
      discordAvatarUrl: r.discord_avatar_url,
      creditsRemaining: r.credits_remaining,
      totalCloudRuns: r.cloud_runs,
      totalUsdSpent: r.usd_spent,
      lastActivityAt: r.last_activity_at,
      createdAt: r.created_at,
      storageBytesUsed: r.storage_bytes,
      storageObjectCount: r.storage_objects,
      storageReconciledAt: r.storage_reconciled_at,
    })),
  };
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

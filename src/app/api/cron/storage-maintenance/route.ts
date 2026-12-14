import { NextResponse } from "next/server";
import { assertCronRequest } from "@/lib/cron-auth";
import { toHttpError } from "@/lib/http-errors";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getStorageService } from "@/services/storage-service";
import { getStorageUsageStore, reconcileStorageUsage } from "@/services/storage-quota-service";
import { purgeExpiredTrash } from "@/services/trash-purge-service";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Daily storage maintenance (Vercel Cron, `vercel.json`, 03:00 UTC). Needs
 * `Authorization: Bearer ${CRON_SECRET}`. Empties expired Trash, then reconciles
 * the usage counters, so they reflect the purge. `?dryRun=1` reports what would
 * change and deletes or writes nothing.
 */
export async function GET(request: Request) {
  const denied = assertCronRequest(request);
  if (denied) return denied;

  const dryRunParam = new URL(request.url).searchParams.get("dryRun");
  const dryRun = dryRunParam === "1" || dryRunParam === "true";

  try {
    const storage = getStorageService();
    const trashPurge = await purgeExpiredTrash(createServiceRoleClient(), storage, { dryRun });
    const reconcile = await reconcileStorageUsage(storage, getStorageUsageStore(), {
      dryRun,
    });
    return NextResponse.json({ ok: true, dryRun, trashPurge, reconcile });
  } catch (err) {
    console.error("[storage-maintenance] failed", err);
    return toHttpError(err);
  }
}

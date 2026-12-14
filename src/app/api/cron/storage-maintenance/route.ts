import { NextResponse } from "next/server";
import { assertCronRequest } from "@/lib/cron-auth";
import { toHttpError } from "@/lib/http-errors";
import { getStorageService } from "@/services/storage-service";
import { getStorageUsageStore, reconcileStorageUsage } from "@/services/storage-quota-service";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Daily storage maintenance (Vercel Cron, `vercel.json`, 03:00 UTC). Needs
 * `Authorization: Bearer ${CRON_SECRET}`. `?dryRun=1` reports what would
 * change and writes nothing. The Trash purge (ticket 06) runs before the reconcile.
 */
export async function GET(request: Request) {
  const denied = assertCronRequest(request);
  if (denied) return denied;

  const dryRunParam = new URL(request.url).searchParams.get("dryRun");
  const dryRun = dryRunParam === "1" || dryRunParam === "true";

  try {
    const reconcile = await reconcileStorageUsage(getStorageService(), getStorageUsageStore(), {
      dryRun,
    });
    return NextResponse.json({ ok: true, dryRun, reconcile });
  } catch (err) {
    console.error("[storage-maintenance] failed", err);
    return toHttpError(err);
  }
}

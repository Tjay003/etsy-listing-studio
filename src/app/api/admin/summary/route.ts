import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/admin-auth";
import { getAdminSummary } from "@/services/admin-credits-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET() {
  try {
    const admin = await requirePlatformAdmin();
    const summary = await getAdminSummary(admin.serviceDb);
    return NextResponse.json({ ok: true, summary });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

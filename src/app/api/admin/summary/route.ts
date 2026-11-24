import { NextResponse } from "next/server";
import { AdminAuthError, requirePlatformAdmin } from "@/lib/admin-auth";
import { getAdminSummary } from "@/services/admin-credits-service";

export async function GET() {
  try {
    const admin = await requirePlatformAdmin();
    const summary = await getAdminSummary(admin.serviceDb);
    return NextResponse.json({ ok: true, summary });
  } catch (err: unknown) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

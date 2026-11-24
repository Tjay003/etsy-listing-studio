import { NextResponse } from "next/server";
import { AdminAuthError, requirePlatformAdmin } from "@/lib/admin-auth";
import { listAdminWorkspaces } from "@/services/admin-credits-service";

export async function GET(request: Request) {
  try {
    const admin = await requirePlatformAdmin();
    const url = new URL(request.url);
    const q = url.searchParams.get("q") || undefined;
    const workspaces = await listAdminWorkspaces(admin.serviceDb, q);
    return NextResponse.json({ ok: true, workspaces });
  } catch (err: unknown) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

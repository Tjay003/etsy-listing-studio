import { NextResponse } from "next/server";
import { AdminAuthError, requirePlatformAdmin } from "@/lib/admin-auth";
import { getWorkspaceAdminLedger } from "@/services/admin-credits-service";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const admin = await requirePlatformAdmin();
    const url = new URL(request.url);
    const limitParam = Number(url.searchParams.get("limit"));
    const limit =
      Number.isInteger(limitParam) && limitParam > 0 && limitParam <= 200
        ? limitParam
        : 100;

    const entries = await getWorkspaceAdminLedger(
      admin.serviceDb,
      params.workspaceId,
      limit
    );
    return NextResponse.json({ ok: true, entries });
  } catch (err: unknown) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

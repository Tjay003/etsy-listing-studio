import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/admin-auth";
import { getWorkspaceAdminLedger } from "@/services/admin-credits-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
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
    return toHttpError(err);
  }
}

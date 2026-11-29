import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/admin-auth";
import { listAdminWorkspaces } from "@/services/admin-credits-service";
import { toHttpError } from "@/lib/http-errors";

export async function GET(request: Request) {
  try {
    const admin = await requirePlatformAdmin();
    const url = new URL(request.url);
    const q = url.searchParams.get("q") || undefined;
    const workspaces = await listAdminWorkspaces(admin.serviceDb, q);
    return NextResponse.json({ ok: true, workspaces });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

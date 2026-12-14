import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/admin-auth";
import { ADMIN_PAGE_SIZE, listAdminWorkspaces } from "@/services/admin-credits-service";
import { toHttpError } from "@/lib/http-errors";

const MAX_PAGE_SIZE = 100;

/** A whole number from 1 to `max`, or `fallback` when the parameter is missing or not a number. */
function intParam(value: string | null, fallback: number, max: number): number {
  const n = value === null ? NaN : Math.trunc(Number(value));
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), max) : fallback;
}

export async function GET(request: Request) {
  try {
    const admin = await requirePlatformAdmin();
    const params = new URL(request.url).searchParams;
    const { rows, total } = await listAdminWorkspaces(admin.serviceDb, {
      query: params.get("q") ?? "",
      page: intParam(params.get("page"), 1, 1_000_000),
      pageSize: intParam(params.get("pageSize"), ADMIN_PAGE_SIZE, MAX_PAGE_SIZE),
    });
    return NextResponse.json({ ok: true, workspaces: rows, total });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

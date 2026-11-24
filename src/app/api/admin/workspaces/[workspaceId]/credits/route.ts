import { NextResponse } from "next/server";
import { AdminAuthError, requirePlatformAdmin } from "@/lib/admin-auth";
import { grantOrAdjustWorkspaceCredits } from "@/services/admin-credits-service";
import { totalAvailableCredits } from "@/services/credit-wallet-service";
import { NotFoundError } from "@/services/errors";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const admin = await requirePlatformAdmin();
    const body = await request.json().catch(() => ({}));

    const creditsDelta = Number(body?.creditsDelta);
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";

    if (!Number.isInteger(creditsDelta) || creditsDelta === 0) {
      return NextResponse.json(
        { error: "creditsDelta must be a non-zero integer" },
        { status: 400 }
      );
    }
    if (!reason) {
      return NextResponse.json(
        { error: "reason is required" },
        { status: 400 }
      );
    }

    const result = await grantOrAdjustWorkspaceCredits(admin.serviceDb, {
      workspaceId: params.workspaceId,
      creditsDelta,
      reason,
      adminEmail: admin.email,
    });

    return NextResponse.json({
      ok: true,
      creditsRemaining: totalAvailableCredits(result),
      result,
    });
  } catch (err: unknown) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof NotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

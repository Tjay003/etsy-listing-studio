import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { batchApproveLatestDrafts } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => ({}));
    const rawIds: unknown[] = Array.isArray(body?.productIds)
      ? body.productIds
      : [];
    const productIds = rawIds.filter(
      (id): id is string => typeof id === "string" && id.trim().length > 0
    );

    if (productIds.length === 0) {
      return NextResponse.json(
        { error: "Select at least 1 listing to approve." },
        { status: 400 }
      );
    }

    const reviewNote =
      typeof body?.reviewNote === "string" && body.reviewNote.trim().length > 0
        ? body.reviewNote.trim()
        : "Batch approved";

    const result = await batchApproveLatestDrafts(
      authCtx.client,
      params.workspaceId,
      productIds,
      reviewNote
    );

    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

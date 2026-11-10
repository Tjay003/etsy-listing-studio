import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { approveDraft } from "@/services/copywriting-service";

export async function POST(
  request: Request,
  {
    params,
  }: {
    params: { workspaceId: string; productId: string; draftId: string };
  }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    let reviewNote = "Approved";
    try {
      const body = await request.json();
      if (body?.reviewNote) reviewNote = body.reviewNote;
    } catch {
      // Body is optional
    }

    const draft = await approveDraft(
      authCtx.client,
      params.workspaceId,
      params.draftId,
      reviewNote
    );

    return NextResponse.json({ ok: true, draft });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    const status =
      msg.includes("Authentication") || msg.includes("token")
        ? 401
        : msg.includes("Unauthorized")
        ? 403
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

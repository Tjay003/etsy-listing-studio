import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { claimNextJob } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId, {
      allowWorkerToken: true,
    });
    const job = await claimNextJob(authCtx.client, params.workspaceId);
    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

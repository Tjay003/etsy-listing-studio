import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { claimNextJob } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";
import {
  isSupportedWorkerVersion,
  OUTDATED_WORKER_MESSAGE,
  WORKER_VERSION_HEADER,
} from "@/lib/cli-sandbox";

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId, {
      allowWorkerToken: true,
    });
    // Older downloaded workers run agy with every permission check off; they
    // get no jobs until the Operator downloads the sandboxed worker.
    if (
      authCtx.authMethod === "worker_token" &&
      !isSupportedWorkerVersion(request.headers.get(WORKER_VERSION_HEADER))
    ) {
      return NextResponse.json(
        { ok: false, error: OUTDATED_WORKER_MESSAGE, code: "WORKER_OUTDATED" },
        { status: 426 }
      );
    }
    const job = await claimNextJob(authCtx.client, params.workspaceId);
    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

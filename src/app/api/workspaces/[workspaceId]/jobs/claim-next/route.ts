import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { claimNextJob } from "@/services/copywriting-service";
import { toHttpError } from "@/lib/http-errors";
import {
  isSupportedWorkerVersion,
  OUTDATED_WORKER_MESSAGE,
  WORKER_VERSION_HEADER,
} from "@/lib/cli-sandbox";
import { WORKER_TOKEN_PREFIX } from "@/services/worker-token-service";

function isWorkerTokenRequest(request: Request): boolean {
  const header = request.headers.get("authorization") ?? "";
  return (
    header.toLowerCase().startsWith("bearer ") &&
    header.slice(7).trim().startsWith(WORKER_TOKEN_PREFIX)
  );
}

export async function POST(request: Request, props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params;
  try {
    // Older downloaded workers run agy with every permission check off; they
    // get no jobs until the Operator downloads the sandboxed worker. Refuse them
    // before the token is verified: verifying stamps last_used_at, and the
    // worker presence badge would then show a worker that never gets jobs.
    if (
      isWorkerTokenRequest(request) &&
      !isSupportedWorkerVersion(request.headers.get(WORKER_VERSION_HEADER))
    ) {
      return NextResponse.json(
        { ok: false, error: OUTDATED_WORKER_MESSAGE, code: "WORKER_OUTDATED" },
        { status: 426 }
      );
    }
    const authCtx = await getApiAuthContext(request, params.workspaceId, {
      allowWorkerToken: true,
    });
    const job = await claimNextJob(authCtx.client, params.workspaceId);
    return NextResponse.json({ ok: true, job });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

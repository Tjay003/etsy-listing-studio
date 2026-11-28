import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  enqueueScenePromptsJob,
  getLatestScenePromptPack,
  planScenePromptsViaCloudApi,
  updateScenePromptPackSelections,
} from "@/services/scene-prompt-service";

function errorStatus(msg: string): number {
  if (msg.includes("Authentication") || msg.includes("token")) return 401;
  if (msg.includes("Unauthorized")) return 403;
  if (msg.includes("not found") || msg.includes("NotFoundError")) return 404;
  return 500;
}

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const [pack, { data: latestJob, error: jobErr }] = await Promise.all([
      getLatestScenePromptPack(
        authCtx.client,
        params.workspaceId,
        params.productId
      ),
      authCtx.client
        .from("jobs")
        .select("*")
        .eq("workspace_id", params.workspaceId)
        .eq("product_id", params.productId)
        .eq("kind", "scene.prompts")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (jobErr) {
      throw new Error(jobErr.message);
    }

    return NextResponse.json(
      {
        ok: true,
        pack,
        activeJob: latestJob ?? null,
        latestJob: latestJob ?? null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: msg }, { status: errorStatus(msg) });
  }
}

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json().catch(() => ({}));
    if (body?.mode === "cloud") {
      const result = await planScenePromptsViaCloudApi(
        authCtx.client,
        params.workspaceId,
        params.productId
      );
      return NextResponse.json(
        { ok: true, pack: result.pack, job: result.job },
        { status: 200 }
      );
    }

    const job = await enqueueScenePromptsJob(
      authCtx.client,
      params.workspaceId,
      params.productId
    );
    return NextResponse.json({ ok: true, job }, { status: 202 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: msg }, { status: errorStatus(msg) });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const body = await request.json();
    const packId = body.packId ?? body.pack_id;
    if (!packId || typeof packId !== "string") {
      return NextResponse.json(
        { error: "packId is required" },
        { status: 400 }
      );
    }

    const pack = await updateScenePromptPackSelections(
      authCtx.client,
      params.workspaceId,
      params.productId,
      packId,
      {
        flowReferenceImageId:
          body.flowReferenceImageId !== undefined
            ? body.flowReferenceImageId
            : body.flow_reference_image_id,
        promptSelections:
          body.promptSelections ?? body.prompt_selections ?? body.prompts,
      }
    );

    return NextResponse.json({ ok: true, pack });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: msg }, { status: errorStatus(msg) });
  }
}

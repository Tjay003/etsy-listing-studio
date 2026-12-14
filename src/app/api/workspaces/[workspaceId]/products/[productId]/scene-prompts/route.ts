import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import {
  enqueueScenePromptsJob,
  getLatestScenePromptPack,
  planScenePromptsViaCloudApi,
  updateScenePromptPackSelections,
} from "@/services/scene-prompt-service";
import { toHttpError } from "@/lib/http-errors";

// Provider calls / ZIP builds can take minutes; provider fetches time out
// at 240 s (src/lib/provider-timeout.ts) so the job fails before this limit.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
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
    return toHttpError(err);
  }
}

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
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
        {
          ok: true,
          pack: result.pack,
          job: result.job,
          creditsDeducted: result.creditsDeducted,
        },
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
    return toHttpError(err);
  }
}

export async function PATCH(
  request: Request,
  props: { params: Promise<{ workspaceId: string; productId: string }> }
) {
  const params = await props.params;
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
    return toHttpError(err);
  }
}

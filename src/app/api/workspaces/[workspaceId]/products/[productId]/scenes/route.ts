import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getAiCapabilities } from "@/lib/feature-flags";
import {
  generateScenesForProduct,
  listSceneVariants,
} from "@/services/scene-generation-service";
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
    const variants = await listSceneVariants(
      authCtx.client,
      params.workspaceId,
      params.productId
    );
    return NextResponse.json({ ok: true, variants });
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

    const body = await request.json();

    const caps = getAiCapabilities();
    if (process.env.NODE_ENV !== "test") {
      if (!caps.scenesEnabled) {
        return NextResponse.json(
          {
            error:
              "AI Scene Generation is currently disabled. Add OPENAI_API_KEY, GEMINI_IMAGE_API_KEY, or AI_SCENES_ENABLED=true to enable.",
          },
          { status: 503 }
        );
      }
      if (body.provider === "google-nanobanana" && !caps.nanobananaScenesEnabled) {
        return NextResponse.json(
          {
            error:
              "Google NanoBanana is not enabled on this server (requires a billed GEMINI_IMAGE_API_KEY). Use GPT Image or Flow ($0).",
          },
          { status: 503 }
        );
      }
      if (
        (body.provider === "openai-gpt-image" || !body.provider) &&
        !caps.openaiScenesEnabled
      ) {
        return NextResponse.json(
          {
            error:
              "OpenAI GPT Image is not enabled on this server. Use NanoBanana or Flow ($0).",
          },
          { status: 503 }
        );
      }
    }

    // The service rejects an unknown provider (422) and treats a
    // non-integer count as 1, so "abc" can't become NaN.
    const { variants, creditsDeducted } = await generateScenesForProduct(
      authCtx.client,
      {
        workspaceId: params.workspaceId,
        productId: params.productId,
        referenceImageId: body.reference_image_id || body.referenceImageId,
        provider: body.provider,
        presetKey: body.preset_key ?? body.presetKey,
        customPrompt: body.custom_prompt ?? body.customPrompt,
        strictProductLock: Boolean(
          body.strict_product_lock ?? body.strictProductLock
        ),
        count: body.count == null ? 1 : Number(body.count),
      }
    );

    return NextResponse.json({ ok: true, variants, creditsDeducted });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

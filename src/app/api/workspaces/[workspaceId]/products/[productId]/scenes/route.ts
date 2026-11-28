import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { getAiCapabilities } from "@/lib/feature-flags";
import { usdToCredits } from "@/lib/ai-usage-pricing";
import {
  PROVIDER_UNIT_COSTS,
  type ImageProviderId,
} from "@/services/image-provider-adapter";
import {
  generateScenesForProduct,
  listSceneVariants,
} from "@/services/scene-generation-service";

export async function GET(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);
    const variants = await listSceneVariants(
      authCtx.client,
      params.workspaceId,
      params.productId
    );
    return NextResponse.json({ ok: true, variants });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    const status =
      msg.includes("Authentication") || msg.includes("token")
        ? 401
        : msg.includes("Unauthorized")
        ? 403
        : msg.includes("not found")
        ? 404
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function POST(
  request: Request,
  { params }: { params: { workspaceId: string; productId: string } }
) {
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);

    if (!getAiCapabilities().scenesEnabled && process.env.NODE_ENV !== "test") {
      return NextResponse.json(
        {
          error:
            "AI Scene Generation is currently disabled. Add OPENAI_API_KEY, GEMINI_IMAGE_API_KEY, or AI_SCENES_ENABLED=true to enable.",
        },
        { status: 503 }
      );
    }

    const body = await request.json();

    const variants = await generateScenesForProduct(authCtx.client, {
      workspaceId: params.workspaceId,
      productId: params.productId,
      referenceImageId: body.reference_image_id || body.referenceImageId,
      provider: body.provider,
      presetKey: body.preset_key ?? body.presetKey,
      customPrompt: body.custom_prompt ?? body.customPrompt,
      strictProductLock: Boolean(
        body.strict_product_lock ?? body.strictProductLock
      ),
      count: body.count ? Number(body.count) : 1,
    });

    const provider = (body.provider || "openai-gpt-image") as ImageProviderId;
    const creditsDeducted = usdToCredits(
      variants.length * (PROVIDER_UNIT_COSTS[provider] ?? 0.041)
    );

    return NextResponse.json({ ok: true, variants, creditsDeducted });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error";
    console.error("[scenes POST] generation failed:", msg);
    const status =
      msg.includes("Insufficient credits")
        ? 402
        : msg.includes("Authentication") || msg.includes("token")
        ? 401
        : msg.includes("Unauthorized")
        ? 403
        : msg.includes("not found")
        ? 404
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

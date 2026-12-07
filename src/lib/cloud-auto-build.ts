import type { ScenePromptPackPayload } from "@/lib/domain/contracts";
import type { ImageProviderId } from "@/services/image-provider-adapter";
import type { SceneVariantRecord } from "@/services/scene-generation-service";

export interface CloudAutoBuildProgress {
  step: "copy" | "prompts" | "images" | "done";
  message: string;
  completedImages?: number;
  totalImages?: number;
}

export interface CloudAutoBuildResult {
  pack: ScenePromptPackPayload;
  variants: SceneVariantRecord[];
  failedCount: number;
  errors: string[];
  creditsDeducted: number;
}

const CLOUD_IDENTITY_LOCK_PREFIX = [
  "Strict Product Lock: Preserve the exact geometry, proportions, printed text, labels, logos, colors, and surface finish of the reference product.",
  "Render a single standalone full-bleed Etsy listing photograph — never a grid or collage. No watermarks, badges, or text overlays.",
].join(" ");

export function buildCloudScenePrompt(cardPrompt: string): string {
  const trimmed = cardPrompt.trim();
  if (!trimmed) return CLOUD_IDENTITY_LOCK_PREFIX;
  return `${CLOUD_IDENTITY_LOCK_PREFIX}\n\nScene: ${trimmed}`;
}

export async function runCloudAutoBuildForProduct(params: {
  workspaceId: string;
  productId: string;
  provider?: ImageProviderId;
  strictLock?: boolean;
  skipCopyIfDraftExists?: boolean;
  skipImages?: boolean;
  onProgress?: (progress: CloudAutoBuildProgress) => void;
}): Promise<CloudAutoBuildResult> {
  const {
    workspaceId,
    productId,
    provider = "openai-gpt-image",
    strictLock = false,
    skipCopyIfDraftExists = false,
    skipImages = false,
    onProgress,
  } = params;

  const totalSteps = skipImages ? (skipCopyIfDraftExists ? 1 : 2) : 3;

  if (!skipCopyIfDraftExists) {
    onProgress?.({
      step: "copy",
      message: `1/${totalSteps} Generating Etsy SEO copy (Cloud)...`,
    });
    const copyRes = await fetch(`/api/workspaces/${workspaceId}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId,
        kind: "copywriting.create",
        mode: "cloud",
      }),
    });
    const copyData = await copyRes.json().catch(() => ({}));
    if (!copyRes.ok) {
      throw new Error(copyData.error || "Cloud copywriting failed");
    }
  }

  const promptsStepNumber = skipImages && skipCopyIfDraftExists ? 1 : 2;
  onProgress?.({
    step: "prompts",
    message: `${promptsStepNumber}/${totalSteps} Planning scene prompts & angles (Cloud Vision)...`,
  });
  const promptRes = await fetch(
    `/api/workspaces/${workspaceId}/products/${productId}/scene-prompts`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "cloud" }),
    }
  );
  const promptData = await promptRes.json().catch(() => ({}));
  if (!promptRes.ok || !promptData.pack) {
    throw new Error(promptData.error || "Cloud scene prompt planning failed");
  }

  const pack = promptData.pack as ScenePromptPackPayload;
  const prompts = pack.prompts || [];
  const totalImages = prompts.length;
  let completedImages = 0;
  let failedCount = 0;
  const errors: string[] = [];
  let creditsDeducted =
    typeof promptData.creditsDeducted === "number" ? promptData.creditsDeducted : 0;

  if (skipImages) {
    onProgress?.({
      step: "done",
      message: `Cloud Copy + ${totalImages} I2I prompt(s) ready for Google Flow.`,
      completedImages: 0,
      totalImages,
    });
    return {
      pack,
      variants: [],
      failedCount: 0,
      errors: [],
      creditsDeducted,
    };
  }

  const createdVariants: SceneVariantRecord[] = [];

  onProgress?.({
    step: "images",
    message: `3/3 Rendering & cleaning 0/${totalImages} images...`,
    completedImages: 0,
    totalImages,
  });

  const queue = [...prompts];
  const workers = Array.from(
    { length: Math.min(2, Math.max(1, queue.length)) },
    async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        const refId =
          item.referenceImageId || pack.flow_reference_image_id || undefined;
        try {
          const res = await fetch(
            `/api/workspaces/${workspaceId}/products/${productId}/scenes`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                reference_image_id: refId,
                custom_prompt: buildCloudScenePrompt(item.prompt),
                provider,
                strict_product_lock: strictLock,
                count: 1,
              }),
            }
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            failedCount += 1;
            errors.push(
              data.error || `Scene render failed (HTTP ${res.status})`
            );
          } else {
            if (Array.isArray(data.variants)) {
              createdVariants.push(...(data.variants as SceneVariantRecord[]));
            }
            if (typeof data.creditsDeducted === "number") {
              creditsDeducted += data.creditsDeducted;
            }
          }
        } catch (err) {
          failedCount += 1;
          errors.push(err instanceof Error ? err.message : "Network error");
        } finally {
          completedImages += 1;
          onProgress?.({
            step: "images",
            message: `3/3 Rendering & cleaning ${completedImages}/${totalImages} images...`,
            completedImages,
            totalImages,
          });
        }
      }
    }
  );

  await Promise.all(workers);

  const creditSuffix =
    creditsDeducted > 0 ? ` · -${creditsDeducted} credits` : "";
  onProgress?.({
    step: "done",
    message: `Auto-Build finished (${createdVariants.length} clean images saved${creditSuffix}).`,
    completedImages: totalImages,
    totalImages,
  });

  return {
    pack,
    variants: createdVariants,
    failedCount,
    errors,
    creditsDeducted,
  };
}

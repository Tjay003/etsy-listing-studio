import type { ScenePromptAnalysis } from "@/lib/domain/contracts";

export type PromptPackExportMode = "flow-agent" | "flow" | "separate";

export interface FlowAgentBrief {
  agentInstructions: string;
  batchPrompt: string;
  videoPrompt: string;
}

export interface BuildFlowAgentBriefParams {
  productTitle?: string | null;
  analysis?: ScenePromptAnalysis | null;
  prompts: Array<{
    id: string;
    label: string;
    prompt: string;
  }>;
}

export function buildFlowAgentBrief(params: BuildFlowAgentBriefParams): FlowAgentBrief {
  const title = params.productTitle?.trim();
  const productType = params.analysis?.productType?.trim();
  const scaleAndSetting = params.analysis?.scaleAndSetting?.trim();

  const contextLines: string[] = [];
  if (title) contextLines.push(`Product: ${title}`);
  if (productType) contextLines.push(`Identified Type & Finish: ${productType}`);
  if (scaleAndSetting) contextLines.push(`Real-World Scale & Setting: ${scaleAndSetting}`);

  const agentInstructions = [
    "IDENTITY LOCK & ETSY LISTING PHOTO RULES (Google Flow Agent Instructions):",
    ...(contextLines.length > 0 ? ["", ...contextLines] : []),
    "",
    "1. Strict Product Lock: Preserve the exact geometry, proportions, printed text, labels, logos, colors, and surface finish of the uploaded reference ingredient (@00-reference-main). Never invent, distort, or rebrand product details.",
    "2. Standalone Full-Frame Photos Only: Generate each requested shot as its own separate, full-bleed Etsy listing photograph. NEVER combine shots into a grid, collage, split-panel, or contact sheet.",
    "3. Clean Commercial Presentation: No added watermarks, promotional badges, text overlays, or borders. Use realistic natural lighting, authentic shadows, and true-to-life scale.",
  ].join("\n");

  const shotList = params.prompts.map(
    (item, idx) => `${idx + 1}. [${item.label}] ${item.prompt.trim()}`
  );

  const batchPrompt = [
    `Using the attached product photo${title ? ` (${title})` : ""} as the exact locked product ingredient, generate ${params.prompts.length} separate full-frame standalone Etsy listing photos (one image per shot — never a grid or collage).`,
    "Keep the product's exact shape, proportions, labels, printed text, colors, and material finish completely unchanged across all shots:",
    "",
    ...shotList,
  ].join("\n");

  const subjectPhrase = productType || title || "the product";
  const videoPrompt = [
    `Slow 5-second tabletop dolly-in on ${subjectPhrase} using the hero photo as the exact first frame.`,
    "Soft natural window light gently shifts across the background surface while the product itself remains completely crisp, static, and unchanged in geometry, labels, and color.",
    "Shallow depth of field, clean editorial Etsy listing video, ambient/silent, no text overlays or logos.",
  ].join(" ");

  return {
    agentInstructions,
    batchPrompt,
    videoPrompt,
  };
}

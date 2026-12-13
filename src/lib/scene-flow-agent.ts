import type { ScenePromptAnalysis } from "@/lib/domain/contracts";

export type PromptPackExportMode = "flow-agent" | "flow" | "separate";

export interface FlowAgentBrief {
  agentInstructions: string;
  batchPrompt: string;
  allInOnePrompt: string;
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
  slotTemplates?: Array<{
    slotLabel: string;
    filename: string;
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
    "4. Original Scene Only (Discard Reference Background): Extract ONLY the physical product from the reference photos. Completely discard and replace the reference photo's room, walls, flooring, props, camera angle, and lighting with a brand-new original interior matching each shot prompt — never copy or closely mimic the supplier's room staging.",
  ].join("\n");

  const shotList = params.prompts.map(
    (item, idx) => `${idx + 1}. [${item.label}] ${item.prompt.trim()}`
  );

  const templateNotes = (params.slotTemplates ?? []).map(
    (t) =>
      `- For [${t.slotLabel}], use the attached template image (${t.filename}) as the base canvas alongside the locked product reference photos.`
  );

  const batchPrompt = [
    `Using the attached product photo${title ? ` (${title})` : ""} as the exact locked product ingredient, generate ${params.prompts.length} separate full-frame standalone Etsy listing photos (one image per shot — never a grid or collage).`,
    "Keep the product's exact shape, proportions, labels, printed text, colors, and material finish completely unchanged across all shots:",
    "",
    ...shotList,
    ...(templateNotes.length > 0 ? ["", "Template References:", ...templateNotes] : []),
  ].join("\n");

  const subjectPhrase = productType || title || "the product";
  const videoPrompt = [
    `Slow 5-second tabletop dolly-in on ${subjectPhrase} using the hero photo as the exact first frame.`,
    "Soft natural window light gently shifts across the background surface while the product itself remains completely crisp, static, and unchanged in geometry, labels, and color.",
    "Shallow depth of field, clean editorial Etsy listing video, ambient/silent, no text overlays or logos.",
  ].join(" ");

  const allInOnePrompt = `${agentInstructions}\n\n${batchPrompt}`;

  return {
    agentInstructions,
    batchPrompt,
    allInOnePrompt,
    videoPrompt,
  };
}

export interface BuildCloudScenePromptParams {
  shotPrompt: string;
  productTitle?: string | null;
  analysis?: ScenePromptAnalysis | null;
  referenceCount?: number;
}

/**
 * Wraps a Cloud scene shot prompt with Flow-Agent-style product-identity lock
 * instructions and multi-angle reference guidance while leaving each shot's
 * setting, camera angle, and lighting free to follow the shot direction.
 */
export function buildCloudScenePrompt(params: BuildCloudScenePromptParams): string {
  const title = params.productTitle?.trim();
  const productType = params.analysis?.productType?.trim();
  const scaleAndSetting = params.analysis?.scaleAndSetting?.trim();
  const refCount = Math.max(1, params.referenceCount ?? 1);

  const identityLines: string[] = [];
  if (title) identityLines.push(`Product: ${title}`);
  if (productType) identityLines.push(`Identified Type & Finish: ${productType}`);
  if (scaleAndSetting) identityLines.push(`Real-World Scale & Setting: ${scaleAndSetting}`);

  const headerLines = [
    "PRODUCT IDENTITY LOCK (Multi-Angle Reference Brief):",
    ...(identityLines.length > 0 ? identityLines : []),
    ...(refCount > 1
      ? [
          `Reference Angles: Inspect all ${refCount} attached reference photos of the same product to understand its exact 3D shape, proportions, back/side structure, labels, colors, and material finish before rendering.`,
        ]
      : []),
    "1. Strict Product Lock: Preserve the exact geometry, proportions, printed text, labels, logos, colors, and surface finish of the reference product. Never invent, distort, or rebrand product details.",
    "2. Standalone Full-Frame Photo Only: Render one clean, full-bleed Etsy listing photograph — never a grid, collage, split-panel, watermark, or text overlay.",
    "3. Original Scene Only (Discard Reference Background): Extract ONLY the physical product and completely replace the reference background, room, flooring, props, and lighting with a fresh, original setting following the scene direction below.",
  ];

  return `${headerLines.join("\n")}\n\nSCENE DIRECTION:\n${params.shotPrompt.trim()}`;
}

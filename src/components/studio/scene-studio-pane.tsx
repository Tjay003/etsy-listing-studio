"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Wand2,
  Sparkles,
  ShieldCheck,
  Check,
  Lock,
  Download,
  Trash2,
  Columns,
  Loader2,
  AlertCircle,
  SlidersHorizontal,
  Copy,
  Upload,
  Terminal,
  ChevronDown,
  ExternalLink,
  Film,
} from "lucide-react";
import {
  ForensicsAuditModal,
} from "@/components/forensics-audit-modal";
import { CopywriterFlowModal } from "@/components/studio/copywriter-flow-modal";
import type { JobRecord } from "@/services/copywriting-service";
import { parseProgressMessage } from "@/lib/copywriting/cli-logs";
import type { SceneVariantRecord } from "@/services/scene-generation-service";
import type { ImageProviderId } from "@/services/image-provider-adapter";
import type { AiCapabilities } from "@/lib/feature-flags";
import {
  buildFlowAgentBrief,
  type PromptPackExportMode,
} from "@/lib/scene-flow-agent";

export interface StudioProductImage {
  id: string;
  role: "main" | "variation" | "description";
  sort_index: number;
  storage_kind: "remote_cdn" | "r2";
  remote_url: string | null;
  r2_key: string | null;
  url?: string;
  variation_name?: string | null;
}

export interface StudioProduct {
  id: string;
  item_number: number;
  item_number_formatted?: string;
  title: string;
  reference_image_id: string | null;
  edited_photos_ready: boolean;
  images?: StudioProductImage[];
}

export interface ScenePromptItem {
  id: string;
  label: string;
  prompt: string;
  referenceImageId: string;
  tileNumber?: number;
}

export interface ScenePromptPack {
  id: string;
  analysis?: {
    productType: string;
    scaleAndSetting: string;
    rationale: string;
  } | null;
  flow_prompt: string;
  flow_reference_image_id: string;
  prompts: ScenePromptItem[];
}

export interface ScenePromptsJob {
  id?: string;
  status: string;
  progress_stage: string | null;
  progress_percent: number;
  progress_message: string | null;
  error: string | null;
}

export interface SceneStudioPaneProps {
  workspaceId: string;
  product: StudioProduct;
  billingEnabled?: boolean;
  aiCapabilities?: AiCapabilities;
  initialVariants?: SceneVariantRecord[];
  onVariantsUpdated?: (variants: SceneVariantRecord[]) => void;
  onCreditDeducted?: (creditsDeducted: number) => void;
}

const PRESET_OPTIONS = [
  {
    key: "marble_wood_hero",
    name: "Marble & wood hero",
    desc: "Polished Carrara pedestal, natural oak, directional morning sun",
    bg: "#ECEAE6",
  },
  {
    key: "hand_held_lifestyle",
    name: "Hand-held lifestyle",
    desc: "Held naturally in human hands, cozy indoor background blur",
    bg: "#F3E4D3",
  },
  {
    key: "desk_flat_lay",
    name: "Desk flat-lay",
    desc: "Top-down Scandinavian desk, ceramic mug, notebook",
    bg: "#D9C3A3",
  },
  {
    key: "warm_daily_context",
    name: "Warm daily context",
    desc: "Bedside table, sunlit morning room, golden hour glow",
    bg: "#F6D9B8",
  },
] as const;

export function SceneStudioPane({
  workspaceId,
  product,
  billingEnabled = false,
  aiCapabilities,
  initialVariants = [],
  onVariantsUpdated,
  onCreditDeducted,
}: SceneStudioPaneProps) {
  const scenesEnabled = aiCapabilities ? aiCapabilities.scenesEnabled : true;
  const images = product.images || [];

  // Generator Controls
  const [optionsOpen, setOptionsOpen] = useState<boolean>(false);
  const [selectedReferenceId, setSelectedReferenceId] = useState<string>(
    product.reference_image_id || images[0]?.id || ""
  );
  const [provider, setProvider] = useState<ImageProviderId>("openai-gpt-image");
  const [strictLock, setStrictLock] = useState<boolean>(true);
  const [selectedPreset, setSelectedPreset] = useState<string>("marble_wood_hero");
  const [customPrompt, setCustomPrompt] = useState<string>("");
  const [generateCount, setGenerateCount] = useState<number>(4);

  // Scene Variants State
  const [variants, setVariants] = useState<SceneVariantRecord[]>(initialVariants);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generationError, setGenerationError] = useState<string | null>(null);

  // Forensics Audit Modal
  const [auditVariant, setAuditVariant] = useState<SceneVariantRecord | null>(null);

  // Compare Modal
  const [compareVariant, setCompareVariant] = useState<SceneVariantRecord | null>(null);

  // Action loading states
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  // Free I2I Prompt Pack State
  const [promptPack, setPromptPack] = useState<ScenePromptPack | null>(null);
  const [promptJob, setPromptJob] = useState<ScenePromptsJob | null>(null);
  const [isLoadingPrompts, setIsLoadingPrompts] = useState<boolean>(false);
  const [isSuggestingPrompts, setIsSuggestingPrompts] = useState<boolean>(false);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [promptMode, setPromptMode] = useState<PromptPackExportMode>(
    scenesEnabled ? "separate" : "flow-agent"
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [cardRenderState, setCardRenderState] = useState<
    Record<string, { status: "idle" | "generating" | "done" | "error"; error?: string }>
  >({});
  const [isGeneratingAll, setIsGeneratingAll] = useState<boolean>(false);
  const [promptFlowModalOpen, setPromptFlowModalOpen] = useState<boolean>(false);
  const [visualConclusionOpen, setVisualConclusionOpen] = useState<boolean>(false);

  // Batch Drop Generated Scenes State
  const [isDraggingFiles, setIsDraggingFiles] = useState<boolean>(false);
  const [isUploadingBatch, setIsUploadingBatch] = useState<boolean>(false);
  const [batchUploadError, setBatchUploadError] = useState<string | null>(null);
  const [batchUploadSuccess, setBatchUploadSuccess] = useState<string | null>(null);
  const batchFileInputRef = useRef<HTMLInputElement | null>(null);

  const isPromptJobActive = Boolean(
    promptJob &&
      (promptJob.status === "queued" || promptJob.status === "processing")
  );

  const fetchScenePrompts = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scene-prompts`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data.ok) {
        const job = data.activeJob ?? data.latestJob ?? null;
        setPromptPack(data.pack ?? null);
        setPromptJob(job);
        if (job?.status === "failed" && job.error) {
          setPromptError(job.error);
        }
      }
    } catch {
      // Non-fatal initial/poll fetch error
    }
  }, [workspaceId, product.id]);

  useEffect(() => {
    let mounted = true;
    setIsLoadingPrompts(true);
    fetchScenePrompts().finally(() => {
      if (mounted) setIsLoadingPrompts(false);
    });
    return () => {
      mounted = false;
    };
  }, [fetchScenePrompts]);

  useEffect(() => {
    if (!isPromptJobActive) return;
    const interval = setInterval(() => {
      void fetchScenePrompts();
    }, 2000);
    return () => clearInterval(interval);
  }, [isPromptJobActive, fetchScenePrompts]);

  const handleSuggestPrompts = async () => {
    setIsSuggestingPrompts(true);
    setPromptError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scene-prompts`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to queue I2I prompt generation");
      }
      if (data.job) {
        setPromptJob(data.job);
      } else {
        await fetchScenePrompts();
      }
    } catch (err: unknown) {
      setPromptError(
        err instanceof Error ? err.message : "Failed to suggest I2I prompts"
      );
    } finally {
      setIsSuggestingPrompts(false);
    }
  };

  const handleSwapFlowImage = async (imageId: string) => {
    if (!promptPack) return;
    const previous = promptPack;
    setPromptPack({ ...promptPack, flow_reference_image_id: imageId });
    setPromptError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scene-prompts`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            packId: promptPack.id,
            flowReferenceImageId: imageId,
          }),
        }
      );
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to save reference image swap");
      }
    } catch (err: unknown) {
      setPromptPack(previous);
      setPromptError(
        err instanceof Error ? err.message : "Failed to save reference image swap"
      );
    }
  };

  const handleSwapSeparateImage = async (promptId: string, imageId: string) => {
    if (!promptPack) return;
    const previous = promptPack;
    const updatedPrompts = promptPack.prompts.map((item) =>
      item.id === promptId ? { ...item, referenceImageId: imageId } : item
    );
    setPromptPack({ ...promptPack, prompts: updatedPrompts });
    setPromptError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scene-prompts`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            packId: promptPack.id,
            prompts: updatedPrompts,
          }),
        }
      );
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to save reference image swap");
      }
    } catch (err: unknown) {
      setPromptPack(previous);
      setPromptError(
        err instanceof Error ? err.message : "Failed to save reference image swap"
      );
    }
  };

  const handleCopyPrompt = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      setPromptError("Could not copy to clipboard");
    }
  };

  const handleEditSeparatePrompt = (promptId: string, nextPrompt: string) => {
    if (!promptPack) return;
    setPromptPack({
      ...promptPack,
      prompts: promptPack.prompts.map((item) =>
        item.id === promptId ? { ...item, prompt: nextPrompt } : item
      ),
    });
  };

  const handleSaveSeparatePrompt = async (promptId: string, nextPrompt: string) => {
    if (!promptPack || !nextPrompt.trim()) return;
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scene-prompts`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            packId: promptPack.id,
            promptSelections: [{ id: promptId, prompt: nextPrompt }],
          }),
        }
      );
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to save edited prompt");
      }
    } catch (err: unknown) {
      setPromptError(
        err instanceof Error ? err.message : "Failed to save edited prompt"
      );
    }
  };

  const handleCloudGenerateCard = async (item: ScenePromptItem) => {
    const refId = item.referenceImageId || flowRefImage?.id || selectedReferenceId;
    if (!refId || !item.prompt.trim()) return;

    setCardRenderState((prev) => ({
      ...prev,
      [item.id]: { status: "generating" },
    }));

    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reference_image_id: refId,
            provider,
            custom_prompt: item.prompt,
            strict_product_lock: strictLock,
            count: 1,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 402) {
          throw new Error(
            "0 credits remaining in your Credit Wallet. Request a Credit Grant in Settings or use Flow Agent ($0)."
          );
        }
        throw new Error(data.error || "Cloud generation failed");
      }

      const created: SceneVariantRecord[] = data.variants || [];
      setVariants((prev) => {
        const merged = [...created, ...prev];
        onVariantsUpdated?.(merged);
        return merged;
      });
      if (billingEnabled) {
        onCreditDeducted?.(4);
      }
      setCardRenderState((prev) => ({
        ...prev,
        [item.id]: { status: "done" },
      }));
    } catch (err: unknown) {
      setCardRenderState((prev) => ({
        ...prev,
        [item.id]: {
          status: "error",
          error: err instanceof Error ? err.message : "Cloud generation failed",
        },
      }));
    }
  };

  const handleCloudGenerateAll = async () => {
    if (!promptPack || promptPack.prompts.length === 0 || isGeneratingAll) return;
    setIsGeneratingAll(true);
    setPromptError(null);
    const queue = [...promptPack.prompts];
    const workerCount = Math.min(2, queue.length);
    try {
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (queue.length > 0) {
            const next = queue.shift();
            if (next) {
              await handleCloudGenerateCard(next);
            }
          }
        })
      );
    } finally {
      setIsGeneratingAll(false);
    }
  };

  const handleBatchFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter(
      (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|avif)$/i.test(f.name)
    );
    if (files.length === 0) {
      setBatchUploadError("Please select or drop image files (PNG, JPG, WebP).");
      return;
    }

    setIsUploadingBatch(true);
    setBatchUploadError(null);
    setBatchUploadSuccess(null);

    try {
      const formData = new FormData();
      for (const file of files) {
        formData.append("files", file);
      }

      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes/batch-upload`,
        {
          method: "POST",
          body: formData,
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to upload and scrub scenes");
      }

      const uploaded: SceneVariantRecord[] = data.variants || [];
      const existingIds = new Set(uploaded.map((v) => v.id));
      const merged = [
        ...uploaded,
        ...variants.filter((v) => !existingIds.has(v.id)),
      ];
      setVariants(merged);
      onVariantsUpdated?.(merged);
      setBatchUploadSuccess(
        `Scrubbed & saved ${uploaded.length} clean ${uploaded.length === 1 ? "scene" : "scenes"}`
      );
    } catch (err: unknown) {
      setBatchUploadError(
        err instanceof Error ? err.message : "Batch upload failed"
      );
    } finally {
      setIsUploadingBatch(false);
      if (batchFileInputRef.current) {
        batchFileInputRef.current.value = "";
      }
    }
  };

  // Counts of images
  const mainCount = images.filter((i) => i.role === "main").length;
  const varCount = images.filter((i) => i.role === "variation").length;
  const descCount = images.filter((i) => i.role === "description").length;

  // Selected reference image object
  const selectedReferenceImage = images.find((i) => i.id === selectedReferenceId) || images[0];

  const getImageUrl = (img?: StudioProductImage) => {
    if (!img) return "/placeholder.svg";
    if (img.storage_kind === "r2" && img.r2_key) {
      return `/api/storage/${img.r2_key}`;
    }
    return img.url || img.remote_url || (img.r2_key ? `/api/storage/${img.r2_key}` : "/placeholder.svg");
  };

  const handleSelectReference = async (imgId: string) => {
    setSelectedReferenceId(imgId);
    try {
      await fetch(`/api/workspaces/${workspaceId}/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference_image_id: imgId }),
      });
    } catch {
      // Non-fatal reference update
    }
  };

  const handleGenerate = async () => {
    setIsGenerating(true);
    setGenerationError(null);

    const creditsCost = generateCount * 4;

    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reference_image_id: selectedReferenceId,
            provider,
            preset_key: selectedPreset,
            custom_prompt: customPrompt.trim() || undefined,
            strict_product_lock: strictLock,
            count: generateCount,
          }),
        }
      );

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 402) {
          throw new Error(
            "0 credits remaining in your Credit Wallet. Request a Credit Grant in Settings or use the Free I2I Prompt Pack ($0)."
          );
        }
        throw new Error(data.error || "Scene generation failed");
      }

      const newVariants = [...(data.variants || []), ...variants];
      setVariants(newVariants);
      onVariantsUpdated?.(newVariants);
      if (billingEnabled) {
        onCreditDeducted?.(creditsCost);
      }
    } catch (err: unknown) {
      setGenerationError(
        err instanceof Error ? err.message : "Failed to generate scene variants"
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleToggleApproval = async (variant: SceneVariantRecord) => {
    setActionLoadingId(variant.id);
    const newApprovedState = !variant.approved;

    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes/${variant.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approved: newApprovedState }),
        }
      );

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to update approval");
      }

      const updated = variants.map((v) =>
        v.id === variant.id ? { ...v, approved: newApprovedState } : v
      );
      setVariants(updated);
      onVariantsUpdated?.(updated);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Approval update failed");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDeleteVariant = async (variantId: string) => {
    if (!confirm("Discard this scene variant? This cannot be undone.")) return;

    setActionLoadingId(variantId);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes/${variantId}`,
        {
          method: "DELETE",
        }
      );

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to discard variant");
      }

      const updated = variants.filter((v) => v.id !== variantId);
      setVariants(updated);
      onVariantsUpdated?.(updated);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Failed to discard variant");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDownloadVariant = (variant: SceneVariantRecord) => {
    const a = document.createElement("a");
    a.href = variant.public_url;
    a.download = `clean_scene_${variant.id.slice(0, 8)}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const approvedCount = variants.filter((v) => v.approved).length;

  const getImageOptionLabel = (img: StudioProductImage, idx: number) => {
    const base = `${img.role.toUpperCase().slice(0, 4)} ${idx + 1}`;
    return img.variation_name ? `${base} · ${img.variation_name}` : base;
  };

  const flowRefImage =
    images.find((i) => i.id === promptPack?.flow_reference_image_id) || images[0];

  const flowAgentBrief = promptPack
    ? buildFlowAgentBrief({
        productTitle: product.title,
        analysis: promptPack.analysis,
        prompts: promptPack.prompts,
      })
    : null;

  return (
    <div className="flex flex-col gap-4 min-w-0">
      {/* Free I2I Prompt Pack ($0) Card */}
      <div className="card flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-ink sm:text-lg">
              Free I2I Prompt Pack ($0)
            </h2>
            <span className="chip bg-accent/20 text-ink">$0 CLI</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {promptJob && (
              <button
                type="button"
                onClick={() => setPromptFlowModalOpen(true)}
                className="btn-secondary min-h-[38px] px-3 text-xs"
                title="Inspect AI Flow & Live CLI activity for prompt suggestions"
              >
                <Terminal size={14} />
                <span>AI Flow</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSuggestPrompts}
              disabled={isSuggestingPrompts || isPromptJobActive || images.length === 0}
              className="btn-primary min-h-[38px] px-3.5 text-xs sm:text-sm"
            >
              {isSuggestingPrompts || isPromptJobActive ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>
                    {isPromptJobActive && promptJob?.progress_percent
                      ? `Scanning ${promptJob.progress_percent}%`
                      : "Scanning..."}
                  </span>
                </>
              ) : (
                <>
                  <Sparkles size={15} />
                  <span>Suggest I2I Prompts</span>
                </>
              )}
            </button>
          </div>
        </div>

        {isPromptJobActive && promptJob && (() => {
          const parsedProgress = parseProgressMessage(promptJob.progress_message);
          return (
            <div className="flex flex-col gap-2 rounded-control border bg-bg-2 p-3 text-xs">
              <div className="flex items-center justify-between gap-2 font-mono font-bold text-ink">
                <span>
                  {promptJob.progress_stage || promptJob.status.toUpperCase()}
                </span>
                <span>{promptJob.progress_percent ?? 0}%</span>
              </div>
              {parsedProgress.summary && (
                <p className="text-muted">{parsedProgress.summary}</p>
              )}
              {parsedProgress.logs.length > 0 && (
                <div className="max-h-36 overflow-y-auto rounded-control border border-line bg-[#18181B] p-2.5 font-mono text-[11px] leading-relaxed text-[#F7F3EC]">
                  {parsedProgress.logs.map((line, i) => (
                    <div key={i} className="whitespace-pre-wrap break-words">
                      {line}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {promptError && (
          <div className="flex items-center gap-2 rounded-control border border-danger-fg bg-danger-bg p-3 text-xs font-semibold text-danger-fg">
            <AlertCircle size={16} className="shrink-0" />
            <span>{promptError}</span>
          </div>
        )}

        {isLoadingPrompts && !promptPack ? (
          <div className="flex items-center gap-2 py-4 text-xs text-muted">
            <Loader2 size={14} className="animate-spin" />
            <span>Loading prompt pack...</span>
          </div>
        ) : !promptPack ? (
          <div className="rounded-control border border-dashed bg-bg p-4 text-xs text-muted">
            Click <strong className="text-ink">Suggest I2I Prompts</strong> to scan the
            48-tile contact sheet and generate ready-to-use prompts &amp; reference
            image picks for Google Flow, Gemini, or ChatGPT.
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {promptPack.analysis && (
              <div className="overflow-hidden rounded-control border-2 border-line bg-bg-2 text-xs">
                <button
                  type="button"
                  data-testid="visual-conclusion-toggle"
                  aria-expanded={visualConclusionOpen}
                  onClick={() => setVisualConclusionOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-bg/60 cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 font-display font-bold text-ink">
                      Visual Conclusion
                    </span>
                    {!visualConclusionOpen && promptPack.analysis.productType && (
                      <span className="truncate font-mono text-[11px] font-medium text-muted">
                        · {promptPack.analysis.productType}
                      </span>
                    )}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-semibold text-muted">
                    <span>{visualConclusionOpen ? "Hide" : "Show"}</span>
                    <ChevronDown
                      size={14}
                      aria-hidden
                      className={`transition-transform duration-200 ${
                        visualConclusionOpen ? "rotate-180" : ""
                      }`}
                    />
                  </span>
                </button>

                <div
                  data-state={visualConclusionOpen ? "open" : "closed"}
                  aria-hidden={!visualConclusionOpen}
                  className="motion-accordion"
                >
                  <div>
                    <div className="space-y-2 border-t border-hair px-3 py-2.5">
                      <p className="font-mono text-[11px] font-semibold leading-relaxed text-ink">
                        {promptPack.analysis.productType}
                        {promptPack.analysis.scaleAndSetting
                          ? ` · ${promptPack.analysis.scaleAndSetting}`
                          : ""}
                      </p>
                      {promptPack.analysis.rationale && (
                        <p className="leading-relaxed text-muted">
                          {promptPack.analysis.rationale}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Mode Toggle */}
            <div className="flex flex-col gap-2">
              <div
                role="tablist"
                aria-label="I2I prompt mode"
                className="grid w-full grid-cols-3 divide-x-2 divide-line rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={promptMode === "separate"}
                  title="Editable scene cards & per-card Cloud Generate"
                  onClick={() => setPromptMode("separate")}
                  className={`h-9 px-2 font-display text-[11px] sm:text-xs font-bold truncate whitespace-nowrap transition-colors cursor-pointer ${
                    promptMode === "separate"
                      ? "bg-ink text-bg"
                      : "bg-card text-ink hover:bg-bg-2"
                  }`}
                >
                  Cards ({promptPack.prompts.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={promptMode === "flow-agent"}
                  title="Google Flow Agent 1-paste batch brief & Veo video prompt"
                  onClick={() => setPromptMode("flow-agent")}
                  className={`h-9 px-2 font-display text-[11px] sm:text-xs font-bold truncate whitespace-nowrap transition-colors cursor-pointer ${
                    promptMode === "flow-agent"
                      ? "bg-ink text-bg"
                      : "bg-card text-ink hover:bg-bg-2"
                  }`}
                >
                  Flow Agent
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={promptMode === "flow"}
                  title="Google Flow Direct Mode (1 scene → 4 variations)"
                  onClick={() => setPromptMode("flow")}
                  className={`h-9 px-2 font-display text-[11px] sm:text-xs font-bold truncate whitespace-nowrap transition-colors cursor-pointer ${
                    promptMode === "flow"
                      ? "bg-ink text-bg"
                      : "bg-card text-ink hover:bg-bg-2"
                  }`}
                >
                  Single (4x)
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-muted">
                  {promptMode === "separate"
                    ? "Edit prompts or render individually"
                    : promptMode === "flow-agent"
                    ? "1-paste batch for Flow Agent mode"
                    : "1 scene → 4 variations in Flow"}
                </span>
                <a
                  href={`/api/workspaces/${workspaceId}/products/${product.id}/scene-prompts/download?mode=${promptMode}`}
                  download={`scene-prompts-${promptMode}.zip`}
                  className="btn-secondary min-h-[32px] px-2.5 text-xs"
                >
                  <Download size={13} />
                  <span>Download (.zip)</span>
                </a>
              </div>
            </div>

            {scenesEnabled && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border-2 border-line bg-bg-2 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-xs font-bold text-ink">
                    Cloud Render:
                  </span>
                  <div className="inline-flex overflow-hidden rounded-control border border-line bg-card">
                    <button
                      type="button"
                      onClick={() => setProvider("openai-gpt-image")}
                      className={`px-2.5 py-1 text-[11px] font-bold transition ${
                        provider === "openai-gpt-image"
                          ? "bg-ink text-bg"
                          : "text-ink hover:bg-bg-2"
                      }`}
                    >
                      GPT Image
                    </button>
                    <button
                      type="button"
                      onClick={() => setProvider("google-nanobanana")}
                      className={`border-l border-line px-2.5 py-1 text-[11px] font-bold transition ${
                        provider === "google-nanobanana"
                          ? "bg-ink text-bg"
                          : "text-ink hover:bg-bg-2"
                      }`}
                    >
                      NanoBanana
                    </button>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-ink">
                    <input
                      type="checkbox"
                      checked={strictLock}
                      onChange={(e) => setStrictLock(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    <span>Strict Lock</span>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={handleCloudGenerateAll}
                  disabled={isGeneratingAll || promptPack.prompts.length === 0}
                  className="btn-primary min-h-[34px] px-3 text-xs"
                >
                  {isGeneratingAll ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Rendering All...</span>
                    </>
                  ) : (
                    <>
                      <Wand2 size={14} />
                      <span>
                        Cloud Generate All ({promptPack.prompts.length}
                        {billingEnabled ? ` · ${promptPack.prompts.length * 4} cr` : ""})
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}

            {promptMode === "flow-agent" && flowAgentBrief ? (
              <div className="flex flex-col gap-3 rounded-control border-2 border-line bg-bg p-3.5 sm:flex-row">
                <div className="flex shrink-0 flex-col gap-2 sm:w-40">
                  <div className="aspect-square w-28 overflow-hidden rounded-control border-2 border-line bg-card shadow-hard-xs sm:w-full">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={getImageUrl(flowRefImage)}
                      alt="Google Flow Agent main ingredient"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <select
                    aria-label="Swap Image for Google Flow Agent"
                    value={promptPack.flow_reference_image_id || flowRefImage?.id || ""}
                    onChange={(e) => handleSwapFlowImage(e.target.value)}
                    disabled={images.length === 0}
                    className="h-8 w-full rounded-control border border-line bg-card px-2 font-mono text-[11px] font-bold text-ink outline-none"
                  >
                    {images.map((img, idx) => (
                      <option key={img.id} value={img.id}>
                        Swap Image: {getImageOptionLabel(img, idx)}
                      </option>
                    ))}
                  </select>
                  <a
                    href="https://labs.google/fx/tools/flow"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary min-h-[34px] justify-center px-2.5 text-xs"
                  >
                    <ExternalLink size={13} />
                    <span>Open Google Flow</span>
                  </a>
                </div>

                <div className="flex flex-1 flex-col gap-2.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-xs font-bold text-ink">
                      1-Paste Agent Batch Brief (4 Distinct Shots)
                    </span>
                    <span className="font-mono text-[10px] font-semibold text-muted">
                      Toggle Agent Mode in Flow
                    </span>
                  </div>
                  <textarea
                    readOnly
                    value={flowAgentBrief.batchPrompt}
                    aria-label="Google Flow Agent batch brief"
                    className="min-h-[160px] w-full flex-1 rounded-control border-2 border-line bg-card p-3 font-mono text-xs leading-relaxed text-ink outline-none"
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyPrompt("flow-agent-batch", flowAgentBrief.batchPrompt)
                      }
                      className="btn-primary min-h-[34px] px-3 text-xs"
                    >
                      {copiedKey === "flow-agent-batch" ? (
                        <>
                          <Check size={14} />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy size={14} />
                          <span>Copy Agent Brief</span>
                        </>
                      )}
                    </button>
                  </div>

                  <details className="rounded-control border-2 border-line bg-card p-2.5 text-xs">
                    <summary className="cursor-pointer select-none font-display font-bold text-ink">
                      Agent Instructions (Identity Lock) &amp; Veo 3.1 Video Prompt
                    </summary>
                    <div className="mt-2.5 flex flex-col gap-3 border-t border-hair pt-2.5">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-[11px] font-bold text-ink">
                            Project Agent Instructions (paste once)
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyPrompt(
                                "flow-agent-instructions",
                                flowAgentBrief.agentInstructions
                              )
                            }
                            className="btn-secondary min-h-[28px] px-2 text-[11px]"
                          >
                            {copiedKey === "flow-agent-instructions" ? (
                              <>
                                <Check size={12} className="text-accent" />
                                <span>Copied!</span>
                              </>
                            ) : (
                              <>
                                <Copy size={12} />
                                <span>Copy Instructions</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="whitespace-pre-wrap rounded-control border border-line/50 bg-bg p-2.5 font-mono text-[11px] leading-relaxed text-ink">
                          {flowAgentBrief.agentInstructions}
                        </pre>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-display text-[11px] font-bold text-ink">
                            <Film size={12} />
                            <span>Veo 3.1 Etsy Video Prompt (Frames to Video)</span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyPrompt(
                                "flow-agent-video",
                                flowAgentBrief.videoPrompt
                              )
                            }
                            className="btn-secondary min-h-[28px] px-2 text-[11px]"
                          >
                            {copiedKey === "flow-agent-video" ? (
                              <>
                                <Check size={12} className="text-accent" />
                                <span>Copied!</span>
                              </>
                            ) : (
                              <>
                                <Copy size={12} />
                                <span>Copy Video Prompt</span>
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="whitespace-pre-wrap rounded-control border border-line/50 bg-bg p-2.5 font-mono text-[11px] leading-relaxed text-ink">
                          {flowAgentBrief.videoPrompt}
                        </pre>
                      </div>
                    </div>
                  </details>
                </div>
              </div>
            ) : promptMode === "flow" ? (
              <div className="flex flex-col gap-3 rounded-control border-2 border-line bg-bg p-3.5 sm:flex-row">
                <div className="flex shrink-0 flex-col gap-2 sm:w-36">
                  <div className="aspect-square w-28 overflow-hidden rounded-control border-2 border-line bg-card shadow-hard-xs sm:w-full">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={getImageUrl(flowRefImage)}
                      alt="Google Flow reference"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <select
                    aria-label="Swap Image for Google Flow"
                    value={promptPack.flow_reference_image_id || flowRefImage?.id || ""}
                    onChange={(e) => handleSwapFlowImage(e.target.value)}
                    disabled={images.length === 0}
                    className="h-8 w-full rounded-control border border-line bg-card px-2 font-mono text-[11px] font-bold text-ink outline-none"
                  >
                    {images.map((img, idx) => (
                      <option key={img.id} value={img.id}>
                        Swap Image: {getImageOptionLabel(img, idx)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-1 flex-col gap-2 min-w-0">
                  <textarea
                    readOnly
                    value={promptPack.flow_prompt}
                    aria-label="Google Flow combined prompt"
                    className="min-h-[140px] w-full flex-1 rounded-control border-2 border-line bg-card p-3 font-mono text-xs leading-relaxed text-ink outline-none"
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyPrompt("flow", promptPack.flow_prompt)}
                      className="btn-secondary min-h-[34px] px-3 text-xs"
                    >
                      {copiedKey === "flow" ? (
                        <>
                          <Check size={14} className="text-accent" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy size={14} />
                          <span>Copy Prompt</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {promptPack.prompts.map((item) => {
                  const itemRefImg =
                    images.find((i) => i.id === item.referenceImageId) || images[0];
                  const renderState = cardRenderState[item.id] ?? { status: "idle" };
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-2.5 rounded-control border-2 border-line bg-bg p-3 shadow-hard-xs"
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-control border border-line bg-card">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={getImageUrl(itemRefImg)}
                            alt={item.label}
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div className="flex flex-1 flex-col gap-1 min-w-0">
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-xs font-bold text-ink">
                              {item.label}
                            </span>
                            {item.tileNumber !== undefined && (
                              <span className="font-mono text-[10px] text-muted">
                                #{item.tileNumber}
                              </span>
                            )}
                          </div>
                          <select
                            aria-label={`Swap Image for ${item.label}`}
                            value={item.referenceImageId || itemRefImg?.id || ""}
                            onChange={(e) =>
                              handleSwapSeparateImage(item.id, e.target.value)
                            }
                            disabled={images.length === 0}
                            className="h-7 w-full rounded-control border border-line bg-card px-1.5 font-mono text-[10px] font-bold text-ink outline-none"
                          >
                            {images.map((img, idx) => (
                              <option key={img.id} value={img.id}>
                                Swap Image: {getImageOptionLabel(img, idx)}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <textarea
                        rows={4}
                        aria-label={`Prompt for ${item.label}`}
                        value={item.prompt}
                        onChange={(e) =>
                          handleEditSeparatePrompt(item.id, e.target.value)
                        }
                        onBlur={(e) =>
                          void handleSaveSeparatePrompt(item.id, e.target.value)
                        }
                        className="flex-1 rounded-control border border-line/60 bg-card p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-accent"
                      />

                      {renderState.status === "error" && renderState.error && (
                        <p className="text-[11px] font-semibold text-danger-fg">
                          {renderState.error}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopyPrompt(item.id, item.prompt)}
                          className="btn-secondary min-h-[32px] px-2.5 text-xs"
                        >
                          {copiedKey === item.id ? (
                            <>
                              <Check size={13} className="text-accent" />
                              <span>Copied!</span>
                            </>
                          ) : (
                            <>
                              <Copy size={13} />
                              <span>Copy Prompt</span>
                            </>
                          )}
                        </button>

                        {scenesEnabled && (
                          <button
                            type="button"
                            onClick={() => void handleCloudGenerateCard(item)}
                            disabled={renderState.status === "generating" || isGeneratingAll}
                            className="btn-primary min-h-[32px] px-2.5 text-xs"
                          >
                            {renderState.status === "generating" ? (
                              <>
                                <Loader2 size={13} className="animate-spin" />
                                <span>Rendering...</span>
                              </>
                            ) : renderState.status === "done" ? (
                              <>
                                <Wand2 size={13} />
                                <span>Regenerate{billingEnabled ? " (4 cr)" : ""}</span>
                              </>
                            ) : (
                              <>
                                <Wand2 size={13} />
                                <span>Cloud Generate{billingEnabled ? " (4 cr)" : ""}</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Batch Drop Generated Scenes Card */}
      <div className="card flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col">
            <h2 className="text-base font-bold text-ink">
              Batch Drop Generated Scenes
            </h2>
            <p className="text-xs text-muted">
              Drop images from Google Flow, Gemini, or ChatGPT to auto-strip EXIF/C2PA
              metadata and save to gallery.
            </p>
          </div>

          {variants.length > 0 && (
            <a
              href={`/api/workspaces/${workspaceId}/products/${product.id}/scenes/download`}
              className="btn-secondary min-h-[36px] px-3 text-xs"
            >
              <Download size={14} />
              <span>Download Clean Scenes (.zip)</span>
            </a>
          )}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFiles(true);
          }}
          onDragLeave={() => setIsDraggingFiles(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFiles(false);
            if (e.dataTransfer.files?.length) {
              void handleBatchFiles(e.dataTransfer.files);
            }
          }}
          onClick={() => batchFileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              batchFileInputRef.current?.click();
            }
          }}
          className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-control border-2 border-dashed p-5 text-center transition-colors ${
            isDraggingFiles
              ? "border-accent bg-accent/10"
              : "border-line/60 bg-bg hover:border-line hover:bg-bg-2"
          }`}
        >
          <input
            ref={batchFileInputRef}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleBatchFiles(e.target.files);
              }
            }}
          />
          {isUploadingBatch ? (
            <>
              <Loader2 size={22} className="animate-spin text-accent" />
              <span className="text-xs font-bold text-ink">
                Scrubbing metadata &amp; saving scenes...
              </span>
            </>
          ) : (
            <>
              <Upload size={20} className="text-ink/70" />
              <span className="text-xs font-bold text-ink">
                Drag &amp; drop generated scenes here, or click to select files
              </span>
              <span className="font-mono text-[10px] text-muted">
                AUTO-SCRUBS EXIF &amp; C2PA · APPROVES INTO GALLERY
              </span>
            </>
          )}
        </div>

        {batchUploadError && (
          <div className="flex items-center gap-2 rounded-control border border-danger-fg bg-danger-bg p-2.5 text-xs font-semibold text-danger-fg">
            <AlertCircle size={15} className="shrink-0" />
            <span>{batchUploadError}</span>
          </div>
        )}

        {batchUploadSuccess && (
          <div className="flex items-center gap-2 rounded-control border border-line bg-accent/20 p-2.5 text-xs font-bold text-ink">
            <Check size={15} className="shrink-0 text-accent" />
            <span>{batchUploadSuccess}</span>
          </div>
        )}
      </div>

      {/* Quick Custom Shot (Single Preset Override) */}
      {scenesEnabled && (
      <details className="card group overflow-hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3.5 text-sm font-bold text-ink select-none sm:px-5 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block font-mono text-xs transition-transform group-open:rotate-90">▸</span>
            Quick Custom Shot (Single Preset Override)
          </span>
          <span className="font-mono text-[11px] text-muted">
            Optional standalone preset generator
          </span>
        </summary>
        <div className="flex flex-col gap-4 border-t p-4 sm:p-5">
            {/* Step 1: Reference Photo Carousel */}
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-ink">
                  1. Reference photo{" "}
                  <span className="font-normal text-muted">
                    · the one that best shows the product
                  </span>
                </span>
                <span className="font-mono text-xs text-muted">
                  MAIN {mainCount} · VAR {varCount} · DESC {descCount}
                </span>
              </div>

              {images.length === 0 ? (
                <div className="rounded-control border border-dashed p-4 text-center text-sm text-muted">
                  No supplier photos found for this product.
                </div>
              ) : (
                <div className="flex gap-2.5 overflow-x-auto pb-2 pt-1">
                  {images.map((img, idx) => {
                    const isSelected = img.id === selectedReferenceId;
                    const label = `${img.role.toUpperCase().slice(0, 4)} ${idx + 1}`;
                    return (
                      <button
                        key={img.id}
                        type="button"
                        aria-label={`Use ${label} as reference`}
                        onClick={() => handleSelectReference(img.id)}
                        className={`relative h-[78px] w-[78px] shrink-0 overflow-hidden rounded-control border-2 transition-all ${
                          isSelected
                            ? "border-line bg-card shadow-hard-accent ring-2 ring-accent"
                            : "border-line/40 bg-card hover:border-line"
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={getImageUrl(img)}
                          alt={label}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute bottom-1 left-1 rounded border border-ink bg-white/95 px-1 py-0.5 font-mono text-[9px] font-bold text-ink">
                          {label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 2: Scene Preset + Compact Options Toggle */}
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-ink">2. Scene Preset</span>
                <div className="relative">
                  <button
                    type="button"
                    aria-expanded={optionsOpen}
                    onClick={() => setOptionsOpen((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control border-2 border-line font-display text-xs font-bold shadow-hard-xs transition-colors cursor-pointer ${
                      optionsOpen
                        ? "bg-ink text-bg"
                        : "bg-card text-ink hover:bg-bg-2"
                    }`}
                  >
                    <SlidersHorizontal size={13} />
                    <span>Options</span>
                    <span className="font-mono text-[10px] opacity-75">
                      · {provider === "openai-gpt-image" ? "GPT 1.5" : "NanoBanana"}
                      {strictLock ? " · Lock" : ""}
                    </span>
                  </button>

                  {optionsOpen && (
                    <div className="mt-2 sm:mt-0 sm:absolute sm:right-0 sm:top-full sm:z-20 sm:w-[340px] rounded-control border-2 border-line bg-card p-3 shadow-hard-md flex flex-col gap-3">
                      <div className="flex flex-col gap-1.5">
                        <span className="font-display text-xs font-bold uppercase tracking-wider text-muted">
                          Image Provider
                        </span>
                        <div
                          role="radiogroup"
                          aria-label="Image provider"
                          className="inline-flex w-full overflow-x-auto rounded-control border bg-card shadow-hard-sm"
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={provider === "openai-gpt-image"}
                            onClick={() => setProvider("openai-gpt-image")}
                            className={`flex flex-1 h-9 shrink-0 whitespace-nowrap items-center justify-center gap-1.5 px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                              provider === "openai-gpt-image"
                                ? "bg-ink text-bg"
                                : "text-ink hover:bg-bg-2"
                            }`}
                          >
                            GPT Image 1.5
                            <span className="rounded bg-accent px-1.5 py-0.5 font-mono text-[9px] font-bold text-accent-on">
                              HI-FI
                            </span>
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={provider === "google-nanobanana"}
                            onClick={() => setProvider("google-nanobanana")}
                            className={`flex flex-1 h-9 shrink-0 whitespace-nowrap items-center justify-center border-l px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                              provider === "google-nanobanana"
                                ? "bg-ink text-bg"
                                : "text-ink hover:bg-bg-2"
                            }`}
                          >
                            NanoBanana 2.5
                          </button>
                        </div>
                      </div>

                      <label className="flex cursor-pointer select-none items-center justify-between gap-2 text-xs font-bold text-ink pt-1 border-t border-line/30">
                        <span className="inline-flex items-center gap-1.5">
                          <Lock size={14} className="text-ink" />
                          Strict 1:1 Product Lock
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={strictLock}
                          onClick={() => setStrictLock(!strictLock)}
                          className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-line p-0.5 transition-colors cursor-pointer ${
                            strictLock ? "bg-accent justify-end" : "bg-card justify-start"
                          }`}
                        >
                          <span className="h-4 w-4 rounded-full bg-ink" />
                        </button>
                      </label>
                    </div>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {PRESET_OPTIONS.map((opt) => {
                  const isSelected = selectedPreset === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setSelectedPreset(opt.key)}
                      className={`flex flex-col overflow-hidden rounded-control border-2 text-left transition-all ${
                        isSelected
                          ? "border-line bg-card shadow-hard-accent"
                          : "border-line/50 bg-card hover:border-line"
                      }`}
                    >
                      <div
                        className="flex h-16 w-full items-center justify-center border-b p-2"
                        style={{ backgroundColor: opt.bg }}
                      >
                        <Sparkles
                          size={22}
                          className={isSelected ? "text-accent" : "text-ink/60"}
                        />
                      </div>
                      <div className="flex items-center justify-between p-2.5">
                        <span className="text-xs font-bold leading-tight text-ink">
                          {opt.name}
                        </span>
                        {isSelected && (
                          <Check size={14} className="shrink-0 text-accent" strokeWidth={3} />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Custom Prompt Box & Generate Action */}
              <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                <textarea
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="Optional: describe your own scene, e.g. on a cream linen sheet with dried flowers, soft window light"
                  className="h-16 flex-1 rounded-control border-2 bg-bg px-3 py-2 text-xs text-ink shadow-hard-sm outline-none placeholder:text-muted focus:border-accent sm:text-sm"
                />

                <div className="flex items-stretch gap-2">
                  <select
                    value={generateCount}
                    onChange={(e) => setGenerateCount(Number(e.target.value))}
                    aria-label="Scene count"
                    className="h-full rounded-control border-2 bg-card px-2.5 font-mono text-xs font-bold text-ink shadow-hard-sm outline-none"
                  >
                    <option value={1}>1 scene</option>
                    <option value={2}>2 scenes</option>
                    <option value={4}>4 scenes</option>
                  </select>

                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={isGenerating || !scenesEnabled}
                    title={
                      !scenesEnabled
                        ? "Paused until OPENAI_API_KEY or GEMINI_API_KEY is added"
                        : undefined
                    }
                    className="btn-primary flex min-h-[48px] items-center gap-2 whitespace-nowrap px-4 text-sm font-bold shadow-hard-md disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isGenerating ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        Generating...
                      </>
                    ) : (
                      <>
                        <Wand2 size={16} />
                        Generate {generateCount} {generateCount === 1 ? "scene" : "scenes"}
                        {billingEnabled && (
                          <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-xs font-semibold text-white">
                            −{generateCount * 4} cr
                          </span>
                        )}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {!scenesEnabled && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-bg-2 px-3 py-2 text-xs"
                  data-testid="scenes-disabled-banner"
                  title="Add OPENAI_API_KEY or GEMINI_API_KEY to automatically re-enable AI scene generation."
                >
                  <span className="font-semibold text-ink">
                    AI Scene Generation is paused
                  </span>
                  <span className="font-mono text-[11px] text-muted">
                    Add OPENAI_API_KEY or GEMINI_API_KEY to automatically re-enable it.
                  </span>
                </div>
              )}

              {generationError && (
                <div className="flex items-center gap-2 rounded-control border border-danger-fg bg-danger-bg p-3 text-xs font-semibold text-danger-fg">
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{generationError}</span>
                </div>
              )}
            </div>
        </div>
      </details>
      )}

          {/* Scene Variants Gallery Card */}
          <div className="card flex flex-col gap-3.5 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-ink sm:text-lg">Scene variants</h2>
                <span className="font-mono text-xs text-muted">
                  {variants.length} GENERATED
                </span>
              </div>
              <span className="rounded-full bg-accent/20 px-2.5 py-0.5 text-xs font-bold text-ink">
                {approvedCount} approved for gallery
              </span>
            </div>

            {variants.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-control border border-dashed py-12 text-center text-muted">
                <Wand2 size={32} className="opacity-40" />
                <p className="text-sm font-medium">
                  {scenesEnabled
                    ? "No scene variants generated yet. Pick a preset and hit Generate above."
                    : "No clean scenes yet. Drop generated images into Batch Drop above to auto-scrub EXIF/C2PA and save them here."}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                {variants.map((v, idx) => (
                  <article
                    key={v.id}
                    className="flex flex-col overflow-hidden rounded-control border-2 bg-card shadow-hard-md"
                  >
                    <div className="relative aspect-[4/3] bg-bg-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={v.public_url}
                        alt={`Scene variant ${idx + 1}`}
                        className="h-full w-full object-cover"
                      />

                      {/* Subtle Forensic Audit Icon Button */}
                      <button
                        type="button"
                        aria-label="Inspect 0 EXIF / 0 C2PA forensic audit"
                        title="Forensic audit: 0 EXIF / 0 C2PA"
                        onClick={() => setAuditVariant(v)}
                        className="absolute left-2.5 top-2.5 inline-flex h-7 w-7 items-center justify-center rounded-full border border-line/70 bg-card/85 text-[#14532D] shadow-hard-xs backdrop-blur-xs transition-all hover:scale-105 hover:bg-card cursor-pointer"
                      >
                        <ShieldCheck size={14} />
                      </button>

                      {/* Approved in Gallery Pill */}
                      {v.approved && (
                        <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full border border-ink bg-accent px-2.5 py-1 text-[11px] font-bold text-accent-on shadow-hard-sm">
                          <Check size={12} strokeWidth={3} />
                          In gallery · #{idx + 1}
                        </span>
                      )}

                      {/* Variant Preset/Provider Tag */}
                      <span className="absolute bottom-2.5 left-2.5 rounded border border-ink bg-white/95 px-2 py-0.5 font-mono text-[10px] font-bold text-ink">
                        {v.preset_key
                          ? PRESET_OPTIONS.find((p) => p.key === v.preset_key)?.name || v.preset_key
                          : v.provider}
                      </span>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex border-t-2 divide-x-2">
                      <button
                        type="button"
                        onClick={() => handleToggleApproval(v)}
                        disabled={actionLoadingId === v.id}
                        className={`flex flex-1 whitespace-nowrap items-center justify-center gap-1.5 py-2.5 px-2 text-xs font-bold transition-colors ${
                          v.approved
                            ? "bg-accent text-accent-on"
                            : "bg-card text-ink hover:bg-bg-2"
                        }`}
                      >
                        <Check size={14} strokeWidth={2.5} />
                        {v.approved ? "In gallery" : "Approve"}
                      </button>

                      <button
                        type="button"
                        aria-label="Compare side by side with original reference"
                        onClick={() => setCompareVariant(v)}
                        className="flex whitespace-nowrap items-center justify-center gap-1 px-3 py-2.5 text-xs font-semibold text-ink hover:bg-bg-2"
                      >
                        <Columns size={14} />
                        Compare
                      </button>

                      <button
                        type="button"
                        aria-label="Download clean asset"
                        onClick={() => handleDownloadVariant(v)}
                        className="flex items-center justify-center px-3 py-2.5 text-ink hover:bg-bg-2"
                      >
                        <Download size={14} />
                      </button>

                      <button
                        type="button"
                        aria-label="Discard variant"
                        onClick={() => handleDeleteVariant(v.id)}
                        disabled={actionLoadingId === v.id}
                        className="flex items-center justify-center px-3 py-2.5 text-danger-fg hover:bg-danger-bg"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

      {/* Forensics Audit Modal */}
      {auditVariant && (
        <ForensicsAuditModal
          isOpen={Boolean(auditVariant)}
          onClose={() => setAuditVariant(null)}
          fileName={`variant-${auditVariant.id.slice(0, 8)}.jpg`}
          itemSubtitle={`Generated by ${auditVariant.provider} · 1024x1024`}
          audit={auditVariant.scrub_audit}
          sanitizedDataUrl={auditVariant.public_url}
          cleanFileName={`clean_scene_${auditVariant.id.slice(0, 8)}.jpg`}
        />
      )}

      {/* Side-by-Side Compare Modal */}
      {compareVariant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b px-5 py-3">
              <div className="flex items-center gap-2">
                <Columns size={18} className="text-accent" />
                <h3 className="text-base font-bold text-ink">
                  Product Geometry Comparison
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCompareVariant(null)}
                className="btn-secondary min-h-[32px] px-3 text-xs"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 overflow-y-auto p-5 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <span className="font-mono text-xs font-bold text-muted uppercase">
                  Original Reference Photo
                </span>
                <div className="aspect-square overflow-hidden rounded-control border-2 bg-bg-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={getImageUrl(selectedReferenceImage)}
                    alt="Original reference"
                    className="h-full w-full object-contain"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <span className="font-mono text-xs font-bold text-muted uppercase">
                  Generated Scene (Strict Lock: {compareVariant.strict_product_lock ? "ON" : "OFF"})
                </span>
                <div className="aspect-square overflow-hidden rounded-control border-2 bg-bg-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={compareVariant.public_url}
                    alt="Generated scene"
                    className="h-full w-full object-contain"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <CopywriterFlowModal
        isOpen={promptFlowModalOpen}
        onClose={() => setPromptFlowModalOpen(false)}
        workspaceId={workspaceId}
        job={promptJob as JobRecord | null}
        copywritingMode="cli_queue"
        onJobUpdated={(updated) => setPromptJob(updated as ScenePromptsJob)}
      />
    </div>
  );
}

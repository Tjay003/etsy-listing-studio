"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Wand2,
  Sparkles,
  ShieldCheck,
  Check,
  Download,
  Trash2,
  Columns,
  Loader2,
  AlertCircle,
  Copy,
  Upload,
  Terminal,
  ChevronDown,
  ExternalLink,
  Film,
  Zap,
  Wallet,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  buildCloudScenePrompt,
  runCloudAutoBuildForProduct,
  type CloudAutoBuildProgress,
} from "@/lib/cloud-auto-build";
import {
  ForensicsAuditModal,
} from "@/components/forensics-audit-modal";
import { CopywriterFlowModal } from "@/components/studio/copywriter-flow-modal";
import type { JobRecord } from "@/services/copywriting-service";
import { parseProgressMessage } from "@/lib/copywriting/cli-logs";
import type { SceneVariantRecord } from "@/services/scene-generation-service";
import type { ImageProviderId } from "@/services/image-provider-adapter";
import type { AiCapabilities } from "@/lib/feature-flags";
import { SupplierImage } from "@/components/supplier-image";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CatalogActivityToast, useActivityToast } from "@/components/activity-toast";
import { useLeaveWarning } from "@/hooks/use-leave-warning";
import { DEFAULT_CREDITS_PER_USD, estimateSceneCredits } from "@/lib/ai-usage-pricing";
import {
  buildFlowAgentBrief,
  type PromptPackExportMode,
} from "@/lib/scene-flow-agent";
import {
  NOT_UPLOADED_MESSAGE,
  OVERSIZE_UPLOAD_MESSAGE,
  errorFromResponse,
  errorMessageOf,
  findOversizedFile,
  isStorageFullError,
  readJsonOrThrow,
  uploadFilesOneByOne,
} from "@/lib/single-file-upload";
import { StorageFullNotice } from "@/components/storage-full-notice";
import { orderGalleryPhotos, SCENE_PRESET_NAMES } from "@/lib/domain/photo-order";
import { GalleryOrderStrip } from "@/components/studio/gallery-order-strip";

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
  sizing_image_ids?: string[];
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
  copywritingMode?: "cli_queue" | "direct_api";
  product: StudioProduct;
  billingEnabled?: boolean;
  /** Server CREDITS_PER_USD; estimates here must not read server-only env vars. */
  creditsPerUsd?: number;
  aiCapabilities?: AiCapabilities;
  /** Approved draft title, else latest draft title, else product title. Feeds the Alt Text default. */
  listingTitle?: string;
  initialVariants?: SceneVariantRecord[];
  onVariantsUpdated?: (variants: SceneVariantRecord[]) => void;
  onCreditDeducted?: (creditsDeducted: number) => void;
  /** Set false when the parent renders its own GalleryOrderStrip to avoid duplicate headings. */
  showGalleryOrderStrip?: boolean;
  /** Reports final batch upload success/error text to a parent banner (survives unmount when scenes appear). */
  onBatchUploadNotice?: (notice: { success: string | null; error: string | null } | null) => void;
}

const EMPTY_VARIANTS: SceneVariantRecord[] = [];

const PRESET_OPTIONS = [
  {
    key: "marble_wood_hero",
    name: SCENE_PRESET_NAMES.marble_wood_hero,
    desc: "Polished Carrara pedestal, natural oak, directional morning sun",
    bg: "#ECEAE6",
  },
  {
    key: "hand_held_lifestyle",
    name: SCENE_PRESET_NAMES.hand_held_lifestyle,
    desc: "Held naturally in human hands, cozy indoor background blur",
    bg: "#F3E4D3",
  },
  {
    key: "desk_flat_lay",
    name: SCENE_PRESET_NAMES.desk_flat_lay,
    desc: "Top-down Scandinavian desk, ceramic mug, notebook",
    bg: "#D9C3A3",
  },
  {
    key: "warm_daily_context",
    name: SCENE_PRESET_NAMES.warm_daily_context,
    desc: "Bedside table, sunlit morning room, golden hour glow",
    bg: "#F6D9B8",
  },
] as const;

export function SceneStudioPane({
  workspaceId,
  copywritingMode = "cli_queue",
  product,
  billingEnabled = false,
  creditsPerUsd = DEFAULT_CREDITS_PER_USD,
  aiCapabilities,
  listingTitle,
  initialVariants = EMPTY_VARIANTS,
  onVariantsUpdated,
  onCreditDeducted,
  showGalleryOrderStrip = true,
  onBatchUploadNotice,
}: SceneStudioPaneProps) {
  const router = useRouter();
  const scenesEnabled = aiCapabilities ? aiCapabilities.scenesEnabled : true;
  const openaiScenesEnabled = aiCapabilities ? aiCapabilities.openaiScenesEnabled : true;
  const nanobananaScenesEnabled = aiCapabilities ? aiCapabilities.nanobananaScenesEnabled : true;
  const cloudCopyEnabled = aiCapabilities ? aiCapabilities.copywritingApiEnabled : true;
  const images = product.images || [];

  // Generator Controls
  const [selectedReferenceId] = useState<string>(
    product.reference_image_id || images[0]?.id || ""
  );
  const [provider, setProvider] = useState<ImageProviderId>(
    !openaiScenesEnabled && nanobananaScenesEnabled
      ? "google-nanobanana"
      : "openai-gpt-image"
  );
  const [strictLock, setStrictLock] = useState<boolean>(false);
  const [isAutoBuilding, setIsAutoBuilding] = useState<boolean>(false);
  const [autoBuildProgress, setAutoBuildProgress] =
    useState<CloudAutoBuildProgress | null>(null);
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [cloudHeaderAction, setCloudHeaderAction] = useState<"auto-build" | "copy-i2i-only">(
    "auto-build"
  );
  const [flowHeaderAction, setFlowHeaderAction] = useState<
    "suggest-cloud" | "copy-i2i-cloud" | "suggest-cli"
  >(() =>
    cloudCopyEnabled && copywritingMode === "direct_api"
      ? "suggest-cloud"
      : "suggest-cli"
  );
  const actionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!actionMenuOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target as Node)) {
        setActionMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActionMenuOpen(false);
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [actionMenuOpen]);

  // Scene Variants State
  const [variants, setVariants] = useState<SceneVariantRecord[]>(initialVariants);

  useEffect(() => {
    setVariants(initialVariants);
  }, [initialVariants]);

  // Forensics Audit Modal
  const [auditVariant, setAuditVariant] = useState<SceneVariantRecord | null>(null);

  // Compare Modal
  const [compareVariant, setCompareVariant] = useState<SceneVariantRecord | null>(null);
  const [compareRefId, setCompareRefId] = useState<string>("");
  const [compareZoom, setCompareZoom] = useState<number>(1);

  const openCompareModal = useCallback(
    (variant: SceneVariantRecord) => {
      setCompareVariant(variant);
      setCompareZoom(1);
      setCompareRefId(selectedReferenceId || images[0]?.id || "");
    },
    [selectedReferenceId, images]
  );

  useEffect(() => {
    if (!compareVariant) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCompareVariant(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [compareVariant]);

  // Action loading states
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [discardTargetId, setDiscardTargetId] = useState<string | null>(null);
  const { toast, showToast, dismissToast } = useActivityToast();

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
  useLeaveWarning(isAutoBuilding || isGeneratingAll);
  const [promptFlowModalOpen, setPromptFlowModalOpen] = useState<boolean>(false);
  const [visualConclusionOpen, setVisualConclusionOpen] = useState<boolean>(false);

  // Batch Drop Generated Scenes State
  const [isDraggingFiles, setIsDraggingFiles] = useState<boolean>(false);
  const [isUploadingBatch, setIsUploadingBatch] = useState<boolean>(false);
  const [batchUploadError, setBatchUploadError] = useState<string | null>(null);
  const [batchUploadSuccess, setBatchUploadSuccess] = useState<string | null>(null);
  // Workspace storage quota hit (507 STORAGE_FULL): one notice per flow, not per file.
  const [storageFull, setStorageFull] = useState<{
    source: "cloud" | "batch";
    message: string;
    trashUrl: string | null;
  } | null>(null);
  const storageFullRef = useRef(false);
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

  const handleSuggestPrompts = async (execMode: "cli" | "cloud" = "cli") => {
    setIsSuggestingPrompts(true);
    setPromptError(null);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scene-prompts`,
        execMode === "cloud"
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ mode: "cloud" }),
            }
          : { method: "POST" }
      );
      if (execMode === "cloud" && res.status === 402) {
        throw new Error(
          "Insufficient credits for Cloud prompt planning. Top up credits or use $0 CLI."
        );
      }
      const data = await readJsonOrThrow<{
        pack?: ScenePromptPack;
        job?: ScenePromptsJob;
        creditsDeducted?: number;
      }>(
        res,
        execMode === "cloud"
          ? "Failed to plan I2I prompts in Cloud"
          : "Failed to queue I2I prompt generation"
      );
      if (data.pack) {
        setPromptPack({
          ...data.pack,
          flow_reference_image_id: data.pack.flow_reference_image_id ?? "",
          prompts: (data.pack.prompts || []).map((p) => ({
            ...p,
            referenceImageId: p.referenceImageId ?? "",
          })),
        });
      }
      if (data.job) {
        setPromptJob(data.job);
      } else {
        await fetchScenePrompts();
      }
      if (typeof data.creditsDeducted === "number" && data.creditsDeducted > 0) {
        onCreditDeducted?.(data.creditsDeducted);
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
        throw new Error(await errorMessageOf(res, "Failed to save reference image swap"));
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
        throw new Error(await errorMessageOf(res, "Failed to save reference image swap"));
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
        throw new Error(await errorMessageOf(res, "Failed to save edited prompt"));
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
            custom_prompt: buildCloudScenePrompt(item.prompt),
            strict_product_lock: strictLock,
            count: 1,
          }),
        }
      );
      if (!res.ok) {
        if (res.status === 402) {
          throw new Error(
            "0 credits remaining in your Credit Wallet. Request a Credit Grant in Settings or use Flow Agent ($0)."
          );
        }
        throw await errorFromResponse(res, "Cloud generation failed");
      }
      const data = await readJsonOrThrow<{ variants?: SceneVariantRecord[] }>(
        res,
        "Cloud generation failed"
      );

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
      if (isStorageFullError(err)) {
        storageFullRef.current = true;
        setStorageFull({ source: "cloud", message: err.message, trashUrl: err.trashUrl });
      }
      setCardRenderState((prev) => ({
        ...prev,
        [item.id]: {
          status: "error",
          error: isStorageFullError(err)
            ? "Not generated"
            : err instanceof Error
              ? err.message
              : "Cloud generation failed",
        },
      }));
    }
  };

  const handleCloudGenerateAll = async () => {
    if (!promptPack || promptPack.prompts.length === 0 || isGeneratingAll) return;
    setIsGeneratingAll(true);
    setPromptError(null);
    setStorageFull(null);
    storageFullRef.current = false;
    const queue = [...promptPack.prompts];
    const workerCount = Math.min(2, queue.length);
    try {
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          // Stop starting new scenes once the Workspace storage is full.
          while (queue.length > 0 && !storageFullRef.current) {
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

    const oversized = findOversizedFile(files);
    if (oversized) {
      setBatchUploadError(`${oversized.name}: ${OVERSIZE_UPLOAD_MESSAGE}`);
      return;
    }

    setIsUploadingBatch(true);
    setBatchUploadError(null);
    setBatchUploadSuccess(null);
    setStorageFull(null);
    onBatchUploadNotice?.(null);

    try {
      // One file per request (Vercel body limit), two at a time; results are
      // merged into the grid as each one arrives. Parent state updates once at
      // the end so StudioView does not unmount this pane mid-batch.
      let merged = variants;
      let savedCount = 0;
      const failures: string[] = [];

      await uploadFilesOneByOne(
        files,
        async (file) => {
          const formData = new FormData();
          formData.append("files", file);
          const res = await fetch(
            `/api/workspaces/${workspaceId}/products/${product.id}/scenes/batch-upload`,
            { method: "POST", body: formData }
          );
          const data = await readJsonOrThrow<{ variants?: SceneVariantRecord[] }>(
            res,
            "Failed to upload and scrub scene"
          );
          return data.variants ?? [];
        },
        {
          concurrency: 2,
          onSettled: (index, result) => {
            if (!result.ok) {
              // Storage full: the notice shows the message once; the file is listed as not uploaded.
              if (isStorageFullError(result.error)) {
                const { message, trashUrl } = result.error;
                setStorageFull({ source: "batch", message, trashUrl });
              }
              failures.push(
                `${files[index].name}: ${
                  isStorageFullError(result.error)
                    ? NOT_UPLOADED_MESSAGE
                    : result.error.message
                }`
              );
              setBatchUploadError(failures.join(" "));
              return;
            }
            const uploadedIds = new Set(result.value.map((v) => v.id));
            merged = [...result.value, ...merged.filter((v) => !uploadedIds.has(v.id))];
            savedCount += result.value.length;
            setVariants(merged);
          },
        }
      );

      const successMsg =
        savedCount > 0
          ? `Scrubbed & saved ${savedCount} clean ${savedCount === 1 ? "scene" : "scenes"}`
          : null;
      const errorMsg = failures.length > 0 ? failures.join(" ") : null;

      if (successMsg) {
        setBatchUploadSuccess(successMsg);
      }
      if (errorMsg) {
        setBatchUploadError(errorMsg);
      }
      if (savedCount > 0) {
        onVariantsUpdated?.(merged);
      }
      if (successMsg || errorMsg) {
        onBatchUploadNotice?.({ success: successMsg, error: errorMsg });
      }
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : "Batch upload failed";
      setBatchUploadError(errorMsg);
      onBatchUploadNotice?.({ success: null, error: errorMsg });
    } finally {
      setIsUploadingBatch(false);
      if (batchFileInputRef.current) {
        batchFileInputRef.current.value = "";
      }
    }
  };

  const getImageUrl = (img?: StudioProductImage) => {
    if (!img) return "/placeholder.svg";
    if (img.storage_kind === "r2" && img.r2_key) {
      return `/api/storage/${img.r2_key}`;
    }
    return img.url || img.remote_url || (img.r2_key ? `/api/storage/${img.r2_key}` : "/placeholder.svg");
  };

  const handleCloudAutoBuild = async (options?: { skipImages?: boolean }) => {
    if (isAutoBuilding || images.length === 0) return;
    const skipImages = Boolean(options?.skipImages);
    setIsAutoBuilding(true);
    setPromptError(null);
    setAutoBuildProgress({
      step: "copy",
      message: skipImages
        ? "1/2 Generating Etsy SEO copy (Cloud)..."
        : "1/3 Generating Etsy SEO copy (Cloud)...",
    });

    try {
      const result = await runCloudAutoBuildForProduct({
        workspaceId,
        productId: product.id,
        provider,
        strictLock,
        skipImages,
        onProgress: (p) => setAutoBuildProgress(p),
      });

      setPromptPack({
        ...result.pack,
        flow_reference_image_id: result.pack.flow_reference_image_id ?? "",
        prompts: result.pack.prompts.map((p) => ({
          ...p,
          referenceImageId: p.referenceImageId ?? "",
        })),
      });
      if (skipImages) {
        setPromptMode("flow-agent");
      }
      if (result.variants.length > 0) {
        const merged = [...result.variants, ...variants];
        setVariants(merged);
        onVariantsUpdated?.(merged);
      }
      if (result.creditsDeducted > 0) {
        onCreditDeducted?.(result.creditsDeducted);
      }
      if (result.failedCount > 0) {
        const detail = result.errors[0] ? ` (${result.errors[0]})` : "";
        setPromptError(
          `Auto-Build finished with ${result.failedCount} failed scene render(s)${detail}. Use Regenerate on any missing card.`
        );
      }
      router.refresh();
    } catch (err: unknown) {
      setPromptError(
        err instanceof Error ? err.message : "Cloud Auto-Build failed"
      );
      setAutoBuildProgress(null);
    } finally {
      setIsAutoBuilding(false);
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
        throw new Error(await errorMessageOf(res, "Failed to update approval"));
      }

      // The server sets the Gallery Order position (append on approve, clear on un-approve).
      const data = (await res.json().catch(() => null)) as { variant?: SceneVariantRecord } | null;
      const saved = data?.variant;
      const updated = variants.map((v) =>
        v.id === variant.id
          ? saved ?? { ...v, approved: newApprovedState, position: newApprovedState ? v.position : null }
          : v
      );
      setVariants(updated);
      onVariantsUpdated?.(updated);
    } catch (err: unknown) {
      showToast({
        tone: "error",
        title: "Approval update failed",
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  // Runs only from the ConfirmDialog's Confirm button.
  const handleDeleteVariant = async (variantId: string) => {
    setActionLoadingId(variantId);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes/${variantId}`,
        {
          method: "DELETE",
        }
      );

      if (!res.ok) {
        throw new Error(await errorMessageOf(res, "Failed to discard variant"));
      }

      const updated = variants.filter((v) => v.id !== variantId);
      setVariants(updated);
      onVariantsUpdated?.(updated);
    } catch (err: unknown) {
      showToast({
        tone: "error",
        title: "Failed to discard variant",
        detail: err instanceof Error ? err.message : undefined,
      });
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

  const galleryPhotos = useMemo(() => orderGalleryPhotos(variants), [variants]);
  const galleryPositionById = useMemo(
    () => new Map(galleryPhotos.map((v, i) => [v.id, i + 1])),
    [galleryPhotos]
  );
  const approvedCount = galleryPhotos.length;

  // Optimistic reorder; rolls back with an error toast when the save fails.
  const handleReorderGallery = async (orderedIds: string[]) => {
    const previous = variants;
    const positionOf = new Map(orderedIds.map((id, i) => [id, i + 1]));
    const optimistic = variants.map((v) =>
      positionOf.has(v.id) ? { ...v, position: positionOf.get(v.id) ?? null } : v
    );
    setVariants(optimistic);
    onVariantsUpdated?.(optimistic);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes/order`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderedIds }),
        }
      );
      if (!res.ok) {
        throw new Error(await errorMessageOf(res, "Failed to save gallery order"));
      }
    } catch (err: unknown) {
      setVariants(previous);
      onVariantsUpdated?.(previous);
      showToast({
        tone: "error",
        title: "Gallery order not saved",
        detail: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleSaveAltText = async (variantId: string, altText: string | null) => {
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes/${variantId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ alt_text: altText }),
        }
      );
      if (!res.ok) {
        throw new Error(await errorMessageOf(res, "Failed to save alt text"));
      }
      const data = (await res.json()) as { variant?: SceneVariantRecord };
      const savedAlt = data.variant?.alt_text ?? null;
      const next = variants.map((v) => (v.id === variantId ? { ...v, alt_text: savedAlt } : v));
      setVariants(next);
      onVariantsUpdated?.(next);
      return true;
    } catch (err: unknown) {
      showToast({
        tone: "error",
        title: "Alt text not saved",
        detail: err instanceof Error ? err.message : undefined,
      });
      return false;
    }
  };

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
      {/* Scene Studio Card */}
      <div className="card flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-bold text-ink sm:text-lg">
              Scene Studio
            </h2>
            {scenesEnabled && (
              <div
                role="tablist"
                aria-label="Scene workflow mode"
                className="inline-flex divide-x-2 divide-line rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={promptMode === "separate"}
                  onClick={() => {
                    setActionMenuOpen(false);
                    setPromptMode("separate");
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 font-display text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    promptMode === "separate"
                      ? "bg-ink text-bg"
                      : "bg-card text-ink hover:bg-bg-2"
                  }`}
                >
                  <Zap size={12} />
                  <span>Cloud Auto</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={promptMode === "flow-agent"}
                  onClick={() => {
                    setActionMenuOpen(false);
                    setPromptMode("flow-agent");
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 font-display text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    promptMode === "flow-agent"
                      ? "bg-ink text-bg"
                      : "bg-card text-ink hover:bg-bg-2"
                  }`}
                >
                  <Sparkles size={12} />
                  <span>Flow ($0)</span>
                </button>
              </div>
            )}
          </div>

          {(() => {
            const isCloudTab = promptMode === "separate" && scenesEnabled;
            const isHeaderBusy = isAutoBuilding || isSuggestingPrompts || isPromptJobActive;
            const headerActions = isCloudTab
              ? [
                  {
                    id: "auto-build",
                    label: "Auto-Build",
                    badge: "Full",
                    title: "1-Click Cloud Auto-Build: Copy + Scene Prompts + Render & Auto-Clean Images",
                    Icon: Zap,
                    run: () => void handleCloudAutoBuild({ skipImages: false }),
                  },
                  ...(cloudCopyEnabled
                    ? [
                        {
                          id: "copy-i2i-only",
                          label: "Copy + I2I Only",
                          badge: "No img",
                          title: "Cloud Copy + I2I Scene Prompts only (~6 credits, skips AI image rendering)",
                          Icon: Wand2,
                          run: () => void handleCloudAutoBuild({ skipImages: true }),
                        },
                      ]
                    : []),
                ]
              : cloudCopyEnabled
                ? [
                    {
                      id: "suggest-cloud",
                      label: "Suggest I2I (Cloud)",
                      badge: "Cloud",
                      title: "Plan 4 I2I Scene Prompts in Cloud (~2 cr, no local CLI worker needed)",
                      Icon: Sparkles,
                      run: () => void handleSuggestPrompts("cloud"),
                    },
                    {
                      id: "copy-i2i-cloud",
                      label: "Copy + I2I (Cloud)",
                      badge: "Full text",
                      title: "Run Cloud SEO Copy + 4 I2I Scene Prompts without AI image rendering (~6 cr)",
                      Icon: Wand2,
                      run: () => void handleCloudAutoBuild({ skipImages: true }),
                    },
                    {
                      id: "suggest-cli",
                      label: "Suggest I2I ($0 CLI)",
                      badge: "$0",
                      title: "Queue I2I prompts to your local CLI worker ($0)",
                      Icon: Terminal,
                      run: () => void handleSuggestPrompts("cli"),
                    },
                  ]
                : [
                    {
                      id: "suggest-cli",
                      label: "Suggest I2I ($0)",
                      badge: "$0",
                      title: "Queue I2I prompts to your local CLI worker ($0)",
                      Icon: Sparkles,
                      run: () => void handleSuggestPrompts("cli"),
                    },
                  ];

            const selectedId = isCloudTab ? cloudHeaderAction : flowHeaderAction;
            const activeAction =
              headerActions.find((a) => a.id === selectedId) ?? headerActions[0];
            const ActiveIcon = activeAction.Icon;
            const busyText = isAutoBuilding
              ? "Auto-Building..."
              : isPromptJobActive && promptJob?.progress_percent
                ? `Scanning ${promptJob.progress_percent}%`
                : isCloudTab
                  ? "Planning..."
                  : "Scanning...";

            return (
              <div className="flex items-center gap-2">
                {promptJob && (
                  <button
                    type="button"
                    onClick={() => setPromptFlowModalOpen(true)}
                    className="btn-secondary min-h-[38px] w-[38px] px-0 text-xs"
                    title="AI Flow Logs"
                    aria-label="Inspect AI Flow & Live CLI activity"
                  >
                    <Terminal size={15} aria-hidden="true" />
                  </button>
                )}

                <div ref={actionMenuRef} className="relative">
                  <div className="inline-flex items-stretch overflow-hidden rounded-control border-2 border-line bg-accent text-accent-on shadow-hard-sm">
                    <button
                      type="button"
                      onClick={() => {
                        setActionMenuOpen(false);
                        activeAction.run();
                      }}
                      disabled={isHeaderBusy || images.length === 0}
                      title={activeAction.title}
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 px-3 text-xs font-bold whitespace-nowrap hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isHeaderBusy ? (
                        <>
                          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          <span>{busyText}</span>
                        </>
                      ) : (
                        <>
                          <ActiveIcon size={14} aria-hidden="true" />
                          <span>{activeAction.label}</span>
                        </>
                      )}
                    </button>

                    {headerActions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setActionMenuOpen((prev) => !prev)}
                        disabled={isHeaderBusy || images.length === 0}
                        aria-label="Choose build action"
                        aria-haspopup="menu"
                        aria-expanded={actionMenuOpen}
                        className="inline-flex min-h-[34px] cursor-pointer items-center justify-center border-l-2 border-line px-2 hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <ChevronDown size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {actionMenuOpen && headerActions.length > 1 && (
                    <div
                      role="menu"
                      className="absolute right-0 top-full z-30 mt-2 w-56 rounded-card border-2 border-line bg-card p-1.5 text-ink shadow-hard-md"
                    >
                      {headerActions.map((action) => {
                        const ItemIcon = action.Icon;
                        const isSelected = action.id === activeAction.id;
                        return (
                          <button
                            key={action.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              if (isCloudTab) {
                                setCloudHeaderAction(
                                  action.id as "auto-build" | "copy-i2i-only"
                                );
                              } else {
                                setFlowHeaderAction(
                                  action.id as
                                    | "suggest-cloud"
                                    | "copy-i2i-cloud"
                                    | "suggest-cli"
                                );
                              }
                              setActionMenuOpen(false);
                              action.run();
                            }}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-control px-2.5 py-2 text-left text-xs font-semibold hover:bg-bg-2 ${
                              isSelected ? "bg-bg-2" : ""
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <ItemIcon size={13} aria-hidden="true" />
                              <span>{action.label}</span>
                            </span>
                            <span className="font-mono text-[10px] text-muted">
                              {action.badge}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>

        {autoBuildProgress && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border-2 border-line bg-accent-soft px-3 py-2 text-xs font-semibold text-ink">
            <span className="flex items-center gap-2">
              {isAutoBuilding ? (
                <Loader2 size={14} className="animate-spin shrink-0" />
              ) : (
                <Check size={14} className="shrink-0 text-ok-fg" />
              )}
              <span>{autoBuildProgress.message}</span>
            </span>
            {!isAutoBuilding && (
              <div className="flex items-center gap-3">
                <Link
                  href="/credits"
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-ink underline hover:opacity-80"
                >
                  <Wallet size={12} />
                  <span>View usage</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setAutoBuildProgress(null)}
                  className="font-mono text-[11px] font-bold text-muted hover:text-ink cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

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
                <div className="max-h-36 overflow-y-auto rounded-control border border-line bg-terminal-bg p-2.5 font-mono text-[11px] leading-relaxed text-terminal-fg">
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

        {storageFull?.source === "cloud" && (
          <StorageFullNotice message={storageFull.message} trashUrl={storageFull.trashUrl} />
        )}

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

            {promptMode === "flow-agent" && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-muted">
                  1-paste batch for Google Flow Agent mode
                </span>
                <a
                  href={`/api/workspaces/${workspaceId}/products/${product.id}/scene-prompts/download?mode=flow-agent`}
                  download="scene-prompts-flow-agent.zip"
                  className="btn-secondary min-h-[32px] px-2.5 text-xs"
                >
                  <Download size={13} />
                  <span>Download (.zip)</span>
                </a>
              </div>
            )}

            {scenesEnabled && promptMode === "separate" && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border-2 border-line bg-bg-2 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-xs font-bold text-ink">
                    Cloud Render:
                  </span>
                  {openaiScenesEnabled && nanobananaScenesEnabled ? (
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
                  ) : (
                    <span className="rounded-control border border-line bg-card px-2.5 py-1 text-[11px] font-bold text-ink">
                      {provider === "google-nanobanana" ? "NanoBanana" : "GPT Image"}
                    </span>
                  )}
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
                        {billingEnabled
                          ? ` · ${estimateSceneCredits(promptPack.prompts.length, provider, creditsPerUsd)} cr`
                          : ""})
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
                    <SupplierImage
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
                    className="h-8 w-full rounded-control border border-line bg-card px-2 font-mono text-[11px] font-bold text-ink focus-ring"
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
                    className="min-h-[160px] w-full flex-1 rounded-control border-2 border-line bg-card p-3 font-mono text-xs leading-relaxed text-ink focus-ring"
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
                    <SupplierImage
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
                    className="h-8 w-full rounded-control border border-line bg-card px-2 font-mono text-[11px] font-bold text-ink focus-ring"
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
                    className="min-h-[140px] w-full flex-1 rounded-control border-2 border-line bg-card p-3 font-mono text-xs leading-relaxed text-ink focus-ring"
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
                          <SupplierImage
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
                            className="h-7 w-full rounded-control border border-line bg-card px-1.5 font-mono text-[10px] font-bold text-ink focus-ring"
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
                        className="flex-1 rounded-control border border-line/60 bg-card p-2.5 font-mono text-[11px] leading-relaxed text-ink focus-ring focus:border-accent"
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
                                <span>Regenerate{billingEnabled ? ` (${estimateSceneCredits(1, provider, creditsPerUsd)} cr)` : ""}</span>
                              </>
                            ) : (
                              <>
                                <Wand2 size={13} />
                                <span>Cloud Generate{billingEnabled ? ` (${estimateSceneCredits(1, provider, creditsPerUsd)} cr)` : ""}</span>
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

      {/* Batch Drop Generated Scenes Card (Flow $0 mode) */}
      {promptMode === "flow-agent" && (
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

        {storageFull?.source === "batch" && (
          <StorageFullNotice message={storageFull.message} trashUrl={storageFull.trashUrl} />
        )}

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
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-accent/20 px-2.5 py-0.5 text-xs font-bold text-ink">
                  {approvedCount} approved for gallery
                </span>
                {variants.length > 0 && (
                  <a
                    href={`/api/workspaces/${workspaceId}/products/${product.id}/scenes/download`}
                    className="btn-secondary min-h-[30px] px-2.5 text-xs"
                  >
                    <Download size={13} />
                    <span>Download (.zip)</span>
                  </a>
                )}
              </div>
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
              <>
              {showGalleryOrderStrip && galleryPhotos.length > 0 && (
                <GalleryOrderStrip
                  photos={galleryPhotos}
                  listingTitle={listingTitle ?? product.title}
                  onReorder={(ids) => void handleReorderGallery(ids)}
                  onSaveAltText={handleSaveAltText}
                />
              )}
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
                        className="absolute left-2.5 top-2.5 inline-flex h-7 w-7 items-center justify-center rounded-full border border-line/70 bg-card/85 text-ok-fg shadow-hard-xs transition-all hover:scale-105 hover:bg-card cursor-pointer"
                      >
                        <ShieldCheck size={14} />
                      </button>

                      {/* Approved in Gallery Pill */}
                      {v.approved && (
                        <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full border border-ink bg-accent px-2.5 py-1 text-[11px] font-bold text-accent-on shadow-hard-sm">
                          <Check size={12} strokeWidth={3} />
                          In gallery · #{galleryPositionById.get(v.id)}
                        </span>
                      )}

                      {/* Variant Preset/Provider Tag */}
                      <span className="absolute bottom-2.5 left-2.5 rounded border border-ink bg-card px-2 py-0.5 font-mono text-[10px] font-bold text-ink">
                        {v.preset_key
                          ? PRESET_OPTIONS.find((p) => p.key === v.preset_key)?.name || v.preset_key
                          : v.provider}
                      </span>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex min-w-0 border-t-2 divide-x-2">
                      <button
                        type="button"
                        onClick={() => handleToggleApproval(v)}
                        disabled={actionLoadingId === v.id}
                        className={`flex min-w-0 flex-1 whitespace-nowrap items-center justify-center gap-1.5 py-2.5 px-2 text-xs font-bold transition-colors cursor-pointer ${
                          v.approved
                            ? "bg-accent text-accent-on"
                            : "bg-card text-ink hover:bg-bg-2"
                        }`}
                      >
                        <Check size={14} strokeWidth={2.5} className="shrink-0" />
                        <span className="truncate">
                          {v.approved ? "In gallery" : "Approve"}
                        </span>
                      </button>

                      <button
                        type="button"
                        aria-label="Compare side by side with supplier photos"
                        title="Compare with supplier photos & sizing charts"
                        onClick={() => openCompareModal(v)}
                        className="flex shrink-0 items-center justify-center px-2.5 py-2.5 text-ink hover:bg-bg-2 cursor-pointer"
                      >
                        <Columns size={14} />
                      </button>

                      <button
                        type="button"
                        aria-label="Download clean asset"
                        title="Download clean image"
                        onClick={() => handleDownloadVariant(v)}
                        className="flex shrink-0 items-center justify-center px-2.5 py-2.5 text-ink hover:bg-bg-2 cursor-pointer"
                      >
                        <Download size={14} />
                      </button>

                      <button
                        type="button"
                        aria-label="Discard variant"
                        title="Delete variant"
                        onClick={() => setDiscardTargetId(v.id)}
                        disabled={actionLoadingId === v.id}
                        className="flex shrink-0 items-center justify-center px-2.5 py-2.5 text-danger-fg hover:bg-danger-bg cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
              </>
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
      {compareVariant && (() => {
        const activeCompareIdx = images.findIndex((i) => i.id === compareRefId);
        const resolvedIdx = activeCompareIdx >= 0 ? activeCompareIdx : 0;
        const activeCompareImg = images[resolvedIdx] || images[0];
        const sizingIds = (product.sizing_image_ids ?? []).filter((id) =>
          images.some((img) => img.id === id)
        );
        const isCurrentSizing = activeCompareImg
          ? sizingIds.includes(activeCompareImg.id)
          : false;
        const isCurrentPrimaryRef = activeCompareImg
          ? activeCompareImg.id === selectedReferenceId
          : false;

        function jumpToNextSizing() {
          if (sizingIds.length === 0) return;
          const curSizingIdx = activeCompareImg
            ? sizingIds.indexOf(activeCompareImg.id)
            : -1;
          const nextSizingId = sizingIds[(curSizingIdx + 1) % sizingIds.length];
          setCompareRefId(nextSizingId);
        }

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-5"
            onClick={() => setCompareVariant(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Product and sizing comparison"
              className="card flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden border-2 border-line bg-card shadow-hard-lg"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line bg-bg-2 px-4 py-3">
                <div className="flex items-center gap-2">
                  <Columns size={18} className="text-accent" />
                  <h3 className="text-sm sm:text-base font-bold text-ink">
                    Product &amp; Sizing Comparison
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setCompareZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))))
                    }
                    disabled={compareZoom <= 1}
                    aria-label="Zoom out"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-line bg-card text-ink hover:bg-accent-soft disabled:opacity-40 cursor-pointer"
                  >
                    <ZoomOut size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareZoom(1)}
                    title="Reset zoom"
                    className="min-w-[50px] rounded-control border border-line bg-card px-2 py-1 font-mono text-xs font-bold hover:bg-accent-soft cursor-pointer"
                  >
                    {Math.round(compareZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCompareZoom((z) => Math.min(3, Number((z + 0.5).toFixed(2))))
                    }
                    disabled={compareZoom >= 3}
                    aria-label="Zoom in"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-line bg-card text-ink hover:bg-accent-soft disabled:opacity-40 cursor-pointer"
                  >
                    <ZoomIn size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareVariant(null)}
                    className="btn-secondary ml-1 min-h-[32px] px-3 text-xs"
                  >
                    Close
                  </button>
                </div>
              </div>

              {/* Side-by-side Panes */}
              <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-bold text-muted uppercase">
                        Supplier Photo #{resolvedIdx + 1}
                      </span>
                      {isCurrentPrimaryRef && (
                        <span className="rounded border border-line bg-accent px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent-on">
                          REF
                        </span>
                      )}
                      {isCurrentSizing && (
                        <span className="rounded border border-line bg-info-bg px-1.5 py-0.5 font-mono text-[10px] font-bold text-info-fg">
                          📐 SIZING
                        </span>
                      )}
                    </div>
                    {sizingIds.length > 0 && (
                      <button
                        type="button"
                        onClick={jumpToNextSizing}
                        className="rounded-control border border-line bg-info-bg px-2 py-0.5 font-mono text-[10px] font-bold text-info-fg hover:opacity-90 cursor-pointer"
                      >
                        📐 Jump to Sizing ({sizingIds.length})
                      </button>
                    )}
                  </div>
                  <div className="aspect-square overflow-auto rounded-control border-2 border-line bg-bg-2">
                    <div
                      style={{
                        transform: `scale(${compareZoom})`,
                        transformOrigin: "center center",
                      }}
                      className="flex h-full w-full items-center justify-center transition-transform duration-100"
                    >
                      <SupplierImage
                        src={getImageUrl(activeCompareImg)}
                        alt={`Supplier photo #${resolvedIdx + 1}`}
                        className="h-full w-full object-contain"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <span className="font-mono text-xs font-bold text-muted uppercase">
                    Generated Scene (Strict Lock: {compareVariant.strict_product_lock ? "ON" : "OFF"})
                  </span>
                  <div className="aspect-square overflow-auto rounded-control border-2 border-line bg-bg-2">
                    <div
                      style={{
                        transform: `scale(${compareZoom})`,
                        transformOrigin: "center center",
                      }}
                      className="flex h-full w-full items-center justify-center transition-transform duration-100"
                    >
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

              {/* Bottom Supplier Photo Picker Strip */}
              {images.length > 1 && (
                <div className="border-t-2 border-line bg-bg-2 px-4 py-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-muted">
                    <span>
                      Pick any supplier photo to compare (does not change locked REF)
                    </span>
                    <span className="font-mono">{images.length} photos</span>
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {images.map((img, idx) => {
                      const isActive = activeCompareImg?.id === img.id;
                      const isRef = img.id === selectedReferenceId;
                      const isSizing = sizingIds.includes(img.id);
                      return (
                        <button
                          key={img.id}
                          type="button"
                          onClick={() => setCompareRefId(img.id)}
                          title={`Compare with photo #${idx + 1}`}
                          className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-control border-2 bg-card cursor-pointer transition ${
                            isActive
                              ? "border-accent ring-2 ring-accent"
                              : "border-line opacity-80 hover:opacity-100"
                          }`}
                        >
                          <SupplierImage
                            src={getImageUrl(img)}
                            alt={`Photo #${idx + 1}`}
                            className="h-full w-full object-cover"
                          />
                          <span className="absolute bottom-0.5 left-0.5 rounded bg-ink/85 px-1 font-mono text-[9px] font-bold text-bg">
                            #{idx + 1}
                          </span>
                          {isSizing ? (
                            <span className="absolute top-0.5 right-0.5 rounded bg-info-bg px-1 font-mono text-[8px] font-bold text-info-fg">
                              📐
                            </span>
                          ) : isRef ? (
                            <span className="absolute top-0.5 right-0.5 rounded bg-accent px-1 font-mono text-[8px] font-bold text-accent-on">
                              REF
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      <CopywriterFlowModal
        isOpen={promptFlowModalOpen}
        onClose={() => setPromptFlowModalOpen(false)}
        workspaceId={workspaceId}
        job={promptJob as JobRecord | null}
        copywritingMode="cli_queue"
        onJobUpdated={(updated) => setPromptJob(updated as ScenePromptsJob)}
      />

      <ConfirmDialog
        open={discardTargetId !== null}
        title="Discard scene variant?"
        description="Discard this scene variant? This cannot be undone."
        confirmLabel="Discard"
        tone="danger"
        onCancel={() => setDiscardTargetId(null)}
        onConfirm={() => {
          if (!discardTargetId) return;
          const variantId = discardTargetId;
          setDiscardTargetId(null);
          void handleDeleteVariant(variantId);
        }}
      />

      <CatalogActivityToast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}

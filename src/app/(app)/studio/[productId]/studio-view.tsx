"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Sparkles,
  Image as ImageIcon,
  FileText,
  PanelLeft,
  Maximize2,
  Minimize2,
  X,
  ZoomIn,
} from "lucide-react";
import { CopywriterPane } from "@/components/studio/copywriter-pane";
import { SceneStudioPane } from "@/components/studio/scene-studio-pane";
import { GalleryOrderStrip } from "@/components/studio/gallery-order-strip";
import { ImageZoomLightbox } from "@/components/studio/image-zoom-lightbox";
import {
  ListingRailContent,
  type StudioRailProduct,
} from "@/components/studio/listing-rail";
import { ScrapedDetailsModal } from "@/components/scraped-details-modal";
import { CatalogActivityToast, useActivityToast } from "@/components/activity-toast";
import {
  CopyToShopModal,
  CopyToShopSummaryBanner,
  type CopyToShopProfileOption,
  type CopyToShopSummary,
} from "@/components/copy-to-shop-modal";
import { setActiveShop } from "../../actions";
import type { SceneVariantRecord } from "@/services/scene-generation-service";
import type { ListingDraftRecord, JobRecord } from "@/services/copywriting-service";
import type { SiblingDraftContext } from "@/services/sibling-context-service";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import {
  isProductListed,
  resolveListedToggleStatus,
  resolveStatusAfterDraftApproval,
} from "@/lib/domain/listed-status";
import { orderGalleryPhotos } from "@/lib/domain/photo-order";
import { errorMessageOf } from "@/lib/single-file-upload";
import { SupplierImage } from "@/components/supplier-image";
import type { AiCapabilities } from "@/lib/feature-flags";

export type { StudioRailProduct };

export interface StudioViewProps {
  workspaceId: string;
  copywritingMode: "cli_queue" | "direct_api";
  billingEnabled?: boolean;
  aiCapabilities?: AiCapabilities;
  /** Server CREDITS_PER_USD, so client-side credit estimates match the server's reservations. */
  creditsPerUsd?: number;
  product: any;
  images: any[];
  drafts: ListingDraftRecord[];
  variants?: SceneVariantRecord[];
  activeJob?: JobRecord | null;
  shopProfile?: any;
  shopProfiles?: CopyToShopProfileOption[];
  creditBalance?: number;
  copyCreditsPerProduct?: number;
  scenePromptCreditsPerProduct?: number;
  prevProductId?: string | null;
  nextProductId?: string | null;
  railProducts?: StudioRailProduct[];
  siblingDrafts?: SiblingDraftContext[];
}

function resolveStudioImageUrl(img?: {
  storage_kind?: string;
  remote_url?: string | null;
  r2_key?: string | null;
  url?: string | null;
} | null): string {
  if (!img) return "/placeholder.svg";
  if (img.storage_kind === "r2" && img.r2_key) {
    return `/api/storage/${img.r2_key}`;
  }
  return img.remote_url || (img.r2_key ? `/api/storage/${img.r2_key}` : null) || img.url || "/placeholder.svg";
}

/** Approved draft title, else the latest draft title, else the Source Product title. */
function pickListingTitle(drafts: ListingDraftRecord[], productTitle: string): string {
  const byVersion = [...drafts].sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
  const approved = byVersion.find((d) => d.review_status === "approved" && d.title?.trim());
  const latest = byVersion.find((d) => d.title?.trim());
  return (approved?.title || latest?.title || productTitle || "").trim();
}

export function StudioView({
  workspaceId,
  copywritingMode,
  billingEnabled = false,
  aiCapabilities,
  creditsPerUsd,
  product,
  images,
  drafts,
  variants,
  activeJob,
  shopProfile,
  shopProfiles = [],
  creditBalance = 0,
  copyCreditsPerProduct = 0,
  scenePromptCreditsPerProduct = 0,
  prevProductId,
  nextProductId,
  railProducts = [],
  siblingDrafts,
}: StudioViewProps) {
  const [inspectorTab, setInspectorTab] = useState<
    "copy" | "prompts" | "supplier" | "details"
  >("copy");
  const [sceneVariants, setSceneVariants] = useState<SceneVariantRecord[]>(
    variants || []
  );
  const [heroSceneId, setHeroSceneId] = useState<string | null>(
    () => variants?.find((v) => v.approved)?.id ?? variants?.[0]?.id ?? null
  );
  const [heroActionPendingId, setHeroActionPendingId] = useState<string | null>(null);
  const [batchUploadNotice, setBatchUploadNotice] = useState<{
    success: string | null;
    error: string | null;
  } | null>(null);
  const [selectedRefImageId, setSelectedRefImageId] = useState<string | null>(
    product.reference_image_id || images[0]?.id || null
  );
  const [sizingImageIds, setSizingImageIds] = useState<string[]>(
    Array.isArray(product.sizing_image_ids) ? product.sizing_image_ids : []
  );
  const [scrapedModalOpen, setScrapedModalOpen] = useState(false);
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [copySummary, setCopySummary] = useState<CopyToShopSummary | null>(null);
  const [switchShopError, setSwitchShopError] = useState<string | null>(null);
  const [isSwitchingShop, startShopSwitchTransition] = useTransition();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [railDrawerOpen, setRailDrawerOpen] = useState(false);
  const [focusModalOpen, setFocusModalOpen] = useState(false);
  const [railItems, setRailItems] = useState<StudioRailProduct[]>(railProducts);
  const [productStatus, setProductStatus] = useState<string>(
    product.status ?? "draft"
  );
  const [isUpdatingListed, setIsUpdatingListed] = useState(false);
  const [listedError, setListedError] = useState<string | null>(null);
  const { toast, showToast, dismissToast } = useActivityToast();
  const router = useRouter();

  useEffect(() => {
    setRailItems(railProducts);
  }, [railProducts]);

  useEffect(() => {
    setProductStatus(product.status ?? "draft");
    setListedError(null);
  }, [product.id, product.status]);

  useEffect(() => {
    setBatchUploadNotice(null);
  }, [product.id]);

  const galleryPhotos = useMemo(() => orderGalleryPhotos(sceneVariants), [sceneVariants]);

  const hasApprovedDraft = drafts.some((d) => d.review_status === "approved");
  const isListed = isProductListed(productStatus);

  async function handleToggleListed() {
    if (isUpdatingListed || product.trashed_at) return;
    const previousStatus = productStatus;
    const nextListed = !isProductListed(productStatus);
    const nextStatus = resolveListedToggleStatus({
      nextListed,
      hasApprovedDraft,
    });
    setListedError(null);
    setIsUpdatingListed(true);
    setProductStatus(nextStatus);
    setRailItems((prev) =>
      prev.map((item) =>
        item.id === product.id ? { ...item, status: nextStatus } : item
      )
    );
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data.error || `Failed to update listed status (HTTP ${res.status})`
        );
      }
      router.refresh();
    } catch (err) {
      setProductStatus(previousStatus);
      setRailItems((prev) =>
        prev.map((item) =>
          item.id === product.id ? { ...item, status: previousStatus } : item
        )
      );
      setListedError(
        err instanceof Error ? err.message : "Failed to update listed status."
      );
    } finally {
      setIsUpdatingListed(false);
    }
  }

  function handleRailProductsApproved(approvedIds: string[]) {
    if (approvedIds.length === 0) return;
    const approvedSet = new Set(approvedIds);
    setRailItems((prev) =>
      prev.map((item) =>
        approvedSet.has(item.id)
          ? {
              ...item,
              status: resolveStatusAfterDraftApproval(item.status),
              latestDraft: {
                version: item.latestDraft?.version ?? 1,
                review_status: "approved",
              },
            }
          : item
      )
    );
    if (approvedSet.has(product.id)) {
      setProductStatus((prev) => resolveStatusAfterDraftApproval(prev));
      router.refresh();
    }
  }

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.pathname === "/studio") {
      window.history.replaceState(null, "", `/studio/${product.id}`);
    }
  }, [product.id]);

  useEffect(() => {
    if (!railDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRailDrawerOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [railDrawerOpen]);

  useEffect(() => {
    if (!focusModalOpen || lightboxIndex !== null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocusModalOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [focusModalOpen, lightboxIndex]);

  const handleToggleListingsRail = () => {
    setRailDrawerOpen((prev) => !prev);
  };

  useEffect(() => {
    if (sceneVariants.length === 0) {
      setHeroSceneId(null);
      if (inspectorTab === "prompts") setInspectorTab("copy");
      return;
    }
    if (!heroSceneId || !sceneVariants.some((v) => v.id === heroSceneId)) {
      setHeroSceneId(
        sceneVariants.find((v) => v.approved)?.id ?? sceneVariants[0]?.id ?? null
      );
    }
  }, [sceneVariants, heroSceneId, inspectorTab]);

  async function handleToggleHeroApproval(variant: SceneVariantRecord) {
    if (heroActionPendingId) return;
    setHeroActionPendingId(variant.id);
    const nextApproved = !variant.approved;
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}/scenes/${variant.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approved: nextApproved }),
        }
      );
      if (!res.ok) {
        throw new Error(await errorMessageOf(res, "Failed to update approval"));
      }
      const data = (await res.json().catch(() => null)) as {
        variant?: SceneVariantRecord;
      } | null;
      const saved = data?.variant;
      setSceneVariants((prev) =>
        prev.map((v) =>
          v.id === variant.id
            ? saved ?? {
                ...v,
                approved: nextApproved,
                position: nextApproved ? v.position : null,
              }
            : v
        )
      );
      router.refresh();
    } catch (err: unknown) {
      showToast({
        tone: "error",
        title: "Approval update failed",
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setHeroActionPendingId(null);
    }
  }

  // Optimistic reorder matching SceneStudioPane; rolls back with an error toast when the save fails.
  const handleReorderGallery = async (orderedIds: string[]) => {
    const previous = sceneVariants;
    const positionOf = new Map(orderedIds.map((id, i) => [id, i + 1]));
    const optimistic = sceneVariants.map((v) =>
      positionOf.has(v.id) ? { ...v, position: positionOf.get(v.id) ?? null } : v
    );
    setSceneVariants(optimistic);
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
      setSceneVariants(previous);
      showToast({
        tone: "error",
        title: "Gallery order not saved",
        detail: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleSaveAltText = async (
    variantId: string,
    altText: string | null
  ): Promise<boolean> => {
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
      setSceneVariants((prev) =>
        prev.map((v) => (v.id === variantId ? { ...v, alt_text: savedAlt } : v))
      );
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

  const formattedItemNum = formatItemNumber(product.item_number);

  const handleSetReferenceImage = async (imageId: string) => {
    setSelectedRefImageId(imageId);
    try {
      await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reference_image_id: imageId }),
        }
      );
    } catch {
      // ignore
    }
  };

  const handleToggleSizingImage = async (imageId: string) => {
    const exists = sizingImageIds.includes(imageId);
    const nextIds = exists
      ? sizingImageIds.filter((id) => id !== imageId)
      : [...sizingImageIds, imageId].slice(0, 5);
    setSizingImageIds(nextIds);
    try {
      await fetch(
        `/api/workspaces/${workspaceId}/products/${product.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sizing_image_ids: nextIds }),
        }
      );
    } catch {
      // ignore
    }
  };

  const hasGeneratedScenes = sceneVariants.length > 0;
  const activeHeroScene =
    sceneVariants.find((v) => v.id === heroSceneId) ?? sceneVariants[0] ?? null;

  const renderSupplierGrid = () => (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      {images.map((img, idx) => (
        <div
          key={img.id}
          className="rounded-control border border-hair overflow-hidden bg-bg flex flex-col"
        >
          <div
            role="button"
            tabIndex={0}
            onClick={() => setLightboxIndex(idx)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setLightboxIndex(idx);
              }
            }}
            title="Click to zoom in"
            className="aspect-square relative bg-bg-2 cursor-zoom-in group"
          >
            <SupplierImage
              src={resolveStudioImageUrl(img)}
              alt={img.role}
              className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-[1.02]"
            />
            <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-card border border-hair font-mono text-[9px] font-bold">
              {img.role.toUpperCase()}
            </span>
            {sizingImageIds.includes(img.id) && (
              <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-info-bg text-info-fg border border-hair font-mono text-[9px] font-bold">
                📐 SIZING
              </span>
            )}
            <span className="absolute bottom-1 right-1 inline-flex h-6 w-6 items-center justify-center rounded border border-hair bg-card/90 text-ink opacity-0 group-hover:opacity-100 transition-opacity">
              <ZoomIn size={12} aria-hidden="true" />
            </span>
          </div>
          <div className="p-2 border-t border-hair text-[11px] font-display flex items-center justify-between gap-1.5">
            <span className="truncate text-muted">
              {img.variation_name || `Image #${idx + 1}`}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleToggleSizingImage(img.id)}
                title="Pin as sizing/dimension chart for full-res AI zoom-in"
                className={`px-1.5 py-0.5 rounded border font-bold cursor-pointer ${
                  sizingImageIds.includes(img.id)
                    ? "bg-info-bg text-info-fg border-line"
                    : "bg-card text-ink border-hair hover:border-line"
                }`}
              >
                📐
              </button>
              <button
                type="button"
                onClick={() => handleSetReferenceImage(img.id)}
                className={`px-2 py-0.5 rounded border font-bold cursor-pointer ${
                  img.id === selectedRefImageId
                    ? "bg-accent text-accent-on border-line"
                    : "bg-card text-ink border-hair hover:border-line"
                }`}
              >
                {img.id === selectedRefImageId ? "REF" : "Use ref"}
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );

  const renderSceneStudioPane = () => (
    <SceneStudioPane
      workspaceId={workspaceId}
      copywritingMode={copywritingMode}
      billingEnabled={billingEnabled}
      creditsPerUsd={creditsPerUsd}
      aiCapabilities={aiCapabilities}
      product={{
        id: product.id,
        item_number: product.item_number,
        item_number_formatted: formattedItemNum,
        title: product.title,
        reference_image_id: selectedRefImageId,
        sizing_image_ids: sizingImageIds,
        edited_photos_ready: Boolean(product.edited_photos_ready),
        images: images.map((img) => ({
          id: img.id,
          role: img.role,
          sort_index: img.sort_index,
          storage_kind: img.storage_kind,
          remote_url: img.remote_url,
          r2_key: img.r2_key,
          url: resolveStudioImageUrl(img),
          variation_name: img.variation_name,
        })),
      }}
      listingTitle={pickListingTitle(drafts, product.title)}
      initialVariants={sceneVariants}
      onVariantsUpdated={setSceneVariants}
      showGalleryOrderStrip={!hasGeneratedScenes}
      onBatchUploadNotice={setBatchUploadNotice}
    />
  );

  const renderStudioWorkspace = () => (
    <div className="flex-1 min-w-0 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Pane: Hero Stage when scenes exist, else Scene Studio Generate/Drop */}
      <section
        aria-label="Visual assets"
        className="min-w-0 lg:col-span-7 flex flex-col gap-4"
      >
        {hasGeneratedScenes && activeHeroScene ? (
          <div className="flex flex-col gap-3">
            <div className="overflow-hidden rounded-card border border-hair bg-card">
              <div className="relative aspect-[4/3] max-h-[460px] w-full bg-bg-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeHeroScene.public_url}
                  alt="Selected generated scene"
                  className="h-full w-full object-contain"
                />
                <span className="absolute top-3 left-3 rounded-control border border-hair bg-card/90 px-2.5 py-1 font-mono text-[11px] font-bold text-ink">
                  {activeHeroScene.preset_key || activeHeroScene.provider}
                </span>
                {activeHeroScene.approved && (
                  <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-control border border-line bg-ok-bg px-2.5 py-1 text-xs font-bold text-ok-fg">
                    <Check size={12} strokeWidth={3} />
                    Approved for gallery
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hair bg-card px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleHeroApproval(activeHeroScene)}
                    disabled={heroActionPendingId === activeHeroScene.id}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-control border px-3 text-xs font-bold transition cursor-pointer ${
                      activeHeroScene.approved
                        ? "border-line bg-accent text-accent-on shadow-hard-xs"
                        : "border-hair bg-bg text-ink hover:border-line"
                    }`}
                  >
                    <Check size={14} strokeWidth={2.5} />
                    <span>{activeHeroScene.approved ? "In gallery" : "Approve for gallery"}</span>
                  </button>
                  <a
                    href={activeHeroScene.public_url}
                    download={`clean_scene_${activeHeroScene.id.slice(0, 8)}.jpg`}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-control border border-hair bg-card px-3 text-xs font-semibold text-ink hover:border-line"
                  >
                    <Download size={14} />
                    <span>Download</span>
                  </a>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectorTab("prompts")}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-control border border-hair bg-card px-3 text-xs font-semibold text-ink hover:border-line cursor-pointer"
                >
                  <Sparkles size={14} />
                  <span>Prompts, Compare &amp; Upload</span>
                </button>
              </div>
            </div>

            {/* Scene Thumbnail Strip */}
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
              {sceneVariants.map((v, idx) => {
                const isActive = v.id === activeHeroScene.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setHeroSceneId(v.id)}
                    className={`group overflow-hidden rounded-control border text-left transition cursor-pointer ${
                      isActive
                        ? "border-2 border-line bg-accent-soft shadow-hard-xs"
                        : "border-hair bg-card hover:border-line"
                    }`}
                  >
                    <div className="relative aspect-[4/3] bg-bg-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={v.public_url}
                        alt={`Scene ${idx + 1}`}
                        className="h-full w-full object-cover"
                      />
                      {v.approved && (
                        <span className="absolute top-1 right-1 inline-flex h-4 w-4 items-center justify-center rounded bg-ok-bg text-ok-fg border border-line">
                          <Check size={10} strokeWidth={3} />
                        </span>
                      )}
                    </div>
                    <div className="truncate px-2 py-1 font-mono text-[10px] font-semibold text-muted">
                      Scene #{idx + 1}
                    </div>
                  </button>
                );
              })}
            </div>

            {batchUploadNotice?.error && (
              <div
                role="alert"
                className="flex items-start justify-between gap-2 rounded-control border border-danger-fg bg-danger-bg p-2.5 text-xs font-semibold text-danger-fg"
              >
                <span className="flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
                  <span>{batchUploadNotice.error}</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setBatchUploadNotice((prev) =>
                      prev?.success ? { success: prev.success, error: null } : null
                    )
                  }
                  aria-label="Dismiss upload error"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-danger-fg hover:bg-card/60 cursor-pointer focus-ring"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            )}

            {batchUploadNotice?.success && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-control border border-line bg-accent/20 p-2.5 text-xs font-bold text-ink"
              >
                <span className="flex items-center gap-2">
                  <Check size={15} className="shrink-0 text-accent" aria-hidden="true" />
                  <span>{batchUploadNotice.success}</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setBatchUploadNotice((prev) =>
                      prev?.error ? { success: null, error: prev.error } : null
                    )
                  }
                  aria-label="Dismiss upload notice"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-muted hover:text-ink cursor-pointer focus-ring"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            )}

            {galleryPhotos.length > 0 && (
              <GalleryOrderStrip
                photos={galleryPhotos}
                listingTitle={pickListingTitle(drafts, product.title)}
                onReorder={(ids) => void handleReorderGallery(ids)}
                onSaveAltText={handleSaveAltText}
              />
            )}
          </div>
        ) : (
          renderSceneStudioPane()
        )}
      </section>

      {/* Right Pane: Calm 4-Tab Inspector (Copywriter sits side-by-side with Hero Stage) */}
      <section className="min-w-0 lg:col-span-5 flex flex-col gap-3">
        <div
          role="tablist"
          aria-label="Listing inspector tabs"
          className="flex flex-wrap items-center gap-1 border-b border-hair"
        >
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === "copy"}
            onClick={() => setInspectorTab("copy")}
            className={`-mb-px inline-flex min-h-[38px] items-center gap-1.5 border-b-2 px-3 py-2 text-xs whitespace-nowrap transition cursor-pointer ${
              inspectorTab === "copy"
                ? "border-accent font-bold text-ink"
                : "border-transparent font-semibold text-muted hover:text-ink"
            }`}
          >
            <FileText size={13} />
            <span>Copy</span>
          </button>

          {hasGeneratedScenes && (
            <button
              type="button"
              role="tab"
              aria-selected={inspectorTab === "prompts"}
              onClick={() => setInspectorTab("prompts")}
              className={`-mb-px inline-flex min-h-[38px] items-center gap-1.5 border-b-2 px-3 py-2 text-xs whitespace-nowrap transition cursor-pointer ${
                inspectorTab === "prompts"
                  ? "border-accent font-bold text-ink"
                  : "border-transparent font-semibold text-muted hover:text-ink"
              }`}
            >
              <Sparkles size={13} />
              <span>Prompts &amp; Render</span>
            </button>
          )}

          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === "supplier"}
            onClick={() => setInspectorTab("supplier")}
            className={`-mb-px inline-flex min-h-[38px] items-center gap-1.5 border-b-2 px-3 py-2 text-xs whitespace-nowrap transition cursor-pointer ${
              inspectorTab === "supplier"
                ? "border-accent font-bold text-ink"
                : "border-transparent font-semibold text-muted hover:text-ink"
            }`}
          >
            <ImageIcon size={13} />
            <span>Supplier ({images.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === "details"}
            onClick={() => setInspectorTab("details")}
            className={`-mb-px inline-flex min-h-[38px] items-center gap-1.5 border-b-2 px-3 py-2 text-xs whitespace-nowrap transition cursor-pointer ${
              inspectorTab === "details"
                ? "border-accent font-bold text-ink"
                : "border-transparent font-semibold text-muted hover:text-ink"
            }`}
          >
            <span>Details</span>
          </button>
        </div>

        {inspectorTab === "copy" && (
          <CopywriterPane
            workspaceId={workspaceId}
            productId={product.id}
            copywritingMode={copywritingMode}
            billingEnabled={billingEnabled}
            copywritingApiEnabled={aiCapabilities?.copywritingApiEnabled ?? false}
            initialDrafts={drafts}
            initialActiveJob={activeJob}
            shopProfile={shopProfile}
            product={{ ...product, status: productStatus }}
            siblingDrafts={siblingDrafts}
            onDraftApproved={(approvedDraft) => {
              setProductStatus((prev) => resolveStatusAfterDraftApproval(prev));
              setRailItems((prev) =>
                prev.map((item) =>
                  item.id === product.id
                    ? {
                        ...item,
                        status: resolveStatusAfterDraftApproval(item.status),
                        latestDraft: {
                          version:
                            approvedDraft?.version ??
                            item.latestDraft?.version ??
                            1,
                          review_status: "approved",
                        },
                      }
                    : item
                )
              );
            }}
          />
        )}

        {inspectorTab === "prompts" && hasGeneratedScenes && renderSceneStudioPane()}

        {inspectorTab === "supplier" && (
          <div className="rounded-card border border-hair bg-card p-4">
            {renderSupplierGrid()}
          </div>
        )}

        {inspectorTab === "details" && (
          <div className="rounded-card border border-hair bg-card p-4 flex flex-col gap-3 text-xs">
            <div>
              <div className="font-mono text-[10px] font-bold uppercase text-muted">
                Source Product Title
              </div>
              <div className="mt-1 font-display text-sm font-bold text-ink">
                {product.title || "Untitled Product"}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 border-t border-hair pt-3">
              <div>
                <div className="font-mono text-[10px] font-bold uppercase text-muted">
                  Quotation Cost
                </div>
                <div className="mt-0.5 font-mono font-semibold text-ink">
                  {product.quotation_price || "Not set"}
                </div>
              </div>
              <div>
                <div className="font-mono text-[10px] font-bold uppercase text-muted">
                  Custom Sell Price
                </div>
                <div className="mt-0.5 font-mono font-semibold text-ink">
                  {product.custom_listing_price || "Auto markup"}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-hair pt-3">
              <button
                type="button"
                onClick={() => setScrapedModalOpen(true)}
                className="btn-secondary min-h-[36px] px-3 text-xs"
              >
                <FileText size={13} />
                <span>Open Scraped Details</span>
              </button>
              <button
                type="button"
                onClick={() => setCopyModalOpen(true)}
                className="btn-secondary min-h-[36px] px-3 text-xs"
              >
                <Copy size={13} />
                <span>Copy to Shop...</span>
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );

  return (
    <div className="flex flex-col min-h-[calc(100vh-130px)] bg-bg">
      {/* Slim Editorial Studio Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hair pb-3.5 mb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <Link
            href="/catalog"
            prefetch={true}
            className="inline-flex items-center gap-1 text-xs font-semibold text-muted underline decoration-hair underline-offset-4 hover:text-ink hover:decoration-line whitespace-nowrap"
          >
            <ChevronLeft size={14} /> Catalog
          </Link>
          <span className="font-mono text-lg font-bold tracking-tight">
            {formattedItemNum}
          </span>
          <h1 className="font-display text-lg font-bold text-ink max-w-full sm:max-w-md truncate">
            {product.title}
          </h1>
          <div className="inline-flex rounded-control border border-hair bg-card overflow-hidden">
            {prevProductId ? (
              <Link
                href={`/studio/${prevProductId}`}
                prefetch={true}
                className="w-8 h-8 flex items-center justify-center text-ink hover:bg-bg-2"
                title="Previous product"
              >
                <ChevronLeft size={15} />
              </Link>
            ) : (
              <span className="w-8 h-8 flex items-center justify-center text-muted cursor-not-allowed">
                <ChevronLeft size={15} />
              </span>
            )}
            <span className="w-px bg-hair h-8" />
            {nextProductId ? (
              <Link
                href={`/studio/${nextProductId}`}
                prefetch={true}
                className="w-8 h-8 flex items-center justify-center text-ink hover:bg-bg-2"
                title="Next product"
              >
                <ChevronRight size={15} />
              </Link>
            ) : (
              <span className="w-8 h-8 flex items-center justify-center text-muted cursor-not-allowed">
                <ChevronRight size={15} />
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Listed on Etsy Toggle */}
          <button
            type="button"
            onClick={() => void handleToggleListed()}
            disabled={isUpdatingListed || Boolean(product.trashed_at)}
            aria-pressed={isListed}
            className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-control border font-display text-xs font-bold transition-colors cursor-pointer focus-ring disabled:opacity-60 disabled:cursor-not-allowed ${
              isListed
                ? "bg-ok-bg text-ok-fg border-line"
                : "bg-card text-ink border-line hover:bg-bg-2"
            }`}
          >
            <Check size={14} aria-hidden="true" />
            <span>Listed on Etsy</span>
          </button>

          {/* Copy to Shop Shortcut */}
          <button
            type="button"
            onClick={() => setCopyModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-control border border-hair bg-card font-display text-xs font-semibold text-ink hover:border-line hover:bg-bg-2 cursor-pointer focus-ring"
          >
            <Copy size={14} aria-hidden="true" />
            <span>Copy to Shop...</span>
          </button>

          {/* Listings Drawer Toggle (slide-out by default for breathing room) */}
          <button
            type="button"
            onClick={handleToggleListingsRail}
            aria-expanded={railDrawerOpen}
            className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-control border font-display text-xs font-semibold transition-colors cursor-pointer ${
              railDrawerOpen
                ? "border-line bg-accent-soft text-ink"
                : "border-hair bg-card text-ink hover:border-line hover:bg-bg-2"
            }`}
          >
            <PanelLeft size={14} />
            <span>Listings ({railItems.length})</span>
          </button>

          {/* Expand Focus View (Blur Modal) */}
          <button
            type="button"
            data-testid="studio-expand-focus-btn"
            onClick={() => setFocusModalOpen(true)}
            aria-expanded={focusModalOpen}
            className="btn-primary h-9 px-3 text-xs"
          >
            <Maximize2 size={14} aria-hidden="true" />
            <span>Expand Focus View</span>
          </button>

          {/* Scraped Details Shortcut */}
          <button
            type="button"
            onClick={() => setScrapedModalOpen(true)}
            title="Scraped details"
            aria-label="Scraped details"
            className="inline-flex items-center justify-center w-9 h-9 rounded-control border border-hair bg-card text-ink hover:border-line hover:bg-bg-2 cursor-pointer focus-ring"
          >
            <FileText size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      {listedError && (
        <p
          role="alert"
          className="mb-4 rounded-control border-2 border-line bg-danger-bg px-3 py-2 text-xs font-semibold text-danger-fg"
        >
          {listedError}
        </p>
      )}

      {copySummary && (
        <div className="mb-4">
          <CopyToShopSummaryBanner
            summary={copySummary}
            switching={isSwitchingShop}
            onDismiss={() => {
              setCopySummary(null);
              setSwitchShopError(null);
            }}
            onSwitchShop={(summary) => {
              const clonedTargetId = summary.copied[0]?.targetProductId;
              const targetHref = clonedTargetId
                ? `/studio/${clonedTargetId}`
                : "/catalog";
              setSwitchShopError(null);
              startShopSwitchTransition(async () => {
                try {
                  await setActiveShop(summary.targetShopProfileId);
                  router.push(targetHref);
                } catch (err) {
                  setSwitchShopError(
                    err instanceof Error
                      ? err.message
                      : "Failed to switch active shop."
                  );
                }
              });
            }}
          />
          {switchShopError && (
            <p
              role="alert"
              className="mt-2 rounded-control border-2 border-line bg-danger-bg px-3 py-2 text-xs font-semibold text-danger-fg"
            >
              {switchShopError}
            </p>
          )}
        </div>
      )}

      {/* Slide-Out Listings Drawer (outside workspace wrapper so Focus View never unmounts panes) */}
      {railDrawerOpen && (
        <div className="fixed inset-0 z-50 flex">
          <button
            type="button"
            aria-label="Close listings backdrop"
            onClick={() => setRailDrawerOpen(false)}
            className="fixed inset-0 bg-ink/40 cursor-pointer"
          />
          <aside
            aria-label="Studio listings drawer"
            className="relative z-10 flex h-full w-[280px] max-w-[85vw] flex-col border-r-2 border-line bg-card shadow-hard-lg"
          >
            <ListingRailContent
              workspaceId={workspaceId}
              products={railItems}
              activeProductId={product.id}
              onNavigate={() => setRailDrawerOpen(false)}
              onClose={() => setRailDrawerOpen(false)}
              onProductsApproved={handleRailProductsApproved}
            />
          </aside>
        </div>
      )}

      {/* Main Studio Area: Single persistent tree position so toggling Focus View never unmounts panes */}
      <div
        className={
          focusModalOpen
            ? "fixed inset-0 z-40 flex items-center justify-center bg-ink/45 backdrop-blur-md p-3 sm:p-6"
            : "flex-1 flex min-w-0 items-stretch gap-4"
        }
        onClick={focusModalOpen ? () => setFocusModalOpen(false) : undefined}
      >
        <div
          role={focusModalOpen ? "dialog" : undefined}
          aria-modal={focusModalOpen ? true : undefined}
          aria-label={focusModalOpen ? "Expanded listing focus view" : undefined}
          className={
            focusModalOpen
              ? "flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-card border-2 border-line bg-bg shadow-hard-lg"
              : "flex-1 flex min-w-0 flex-col"
          }
          onClick={focusModalOpen ? (e) => e.stopPropagation() : undefined}
        >
          {focusModalOpen ? (
            <div
              key="focus-modal-header"
              className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line bg-card px-4 py-3 sm:px-6"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <span className="font-mono text-lg font-bold tracking-tight">
                  {formattedItemNum}
                </span>
                <h2 className="font-display text-base font-bold text-ink truncate max-w-full sm:max-w-md">
                  {product.title}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleListed()}
                  disabled={isUpdatingListed || Boolean(product.trashed_at)}
                  aria-pressed={isListed}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-control border-2 font-display text-xs font-bold shadow-hard-xs transition-colors cursor-pointer focus-ring disabled:opacity-60 ${
                    isListed
                      ? "bg-ok-bg text-ok-fg border-line"
                      : "bg-card text-ink border-line hover:bg-bg-2"
                  }`}
                >
                  <Check size={14} aria-hidden="true" />
                  <span>Listed on Etsy</span>
                </button>
                <div className="inline-flex rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs">
                  {prevProductId ? (
                    <Link
                      href={`/studio/${prevProductId}`}
                      prefetch={true}
                      className="w-9 h-8 flex items-center justify-center text-ink hover:bg-bg-2"
                      title="Previous product"
                    >
                      <ChevronLeft size={16} />
                    </Link>
                  ) : (
                    <span className="w-9 h-8 flex items-center justify-center text-muted cursor-not-allowed">
                      <ChevronLeft size={16} />
                    </span>
                  )}
                  <span className="w-0.5 bg-line h-8" />
                  {nextProductId ? (
                    <Link
                      href={`/studio/${nextProductId}`}
                      prefetch={true}
                      className="w-9 h-8 flex items-center justify-center text-ink hover:bg-bg-2"
                      title="Next product"
                    >
                      <ChevronRight size={16} />
                    </Link>
                  ) : (
                    <span className="w-9 h-8 flex items-center justify-center text-muted cursor-not-allowed">
                      <ChevronRight size={16} />
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  data-testid="studio-close-focus-btn"
                  onClick={() => setFocusModalOpen(false)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-control border-2 border-line bg-ink font-display text-xs font-bold text-bg shadow-hard-xs hover:opacity-90 cursor-pointer focus-ring"
                >
                  <Minimize2 size={14} aria-hidden="true" />
                  <span>Close Focus View</span>
                </button>
              </div>
            </div>
          ) : null}
          <div
            key="studio-workspace-host"
            className={
              focusModalOpen
                ? "flex-1 overflow-y-auto p-4 sm:p-6"
                : "flex-1 min-w-0 flex"
            }
          >
            {renderStudioWorkspace()}
          </div>
        </div>
      </div>

      <ScrapedDetailsModal
        isOpen={scrapedModalOpen}
        onClose={() => setScrapedModalOpen(false)}
        workspaceId={workspaceId}
        productId={product.id}
        initialTitle={product.title}
      />

      <CopyToShopModal
        open={copyModalOpen}
        onClose={() => setCopyModalOpen(false)}
        workspaceId={workspaceId}
        currentShopId={product.shop_profile_id || shopProfile?.id || ""}
        shopProfiles={shopProfiles}
        products={[
          {
            id: product.id,
            title: product.title,
            itemNumberFormatted: formattedItemNum,
          },
        ]}
        copywritingMode={copywritingMode}
        creditBalance={creditBalance}
        copyCreditsPerProduct={copyCreditsPerProduct}
        scenePromptCreditsPerProduct={scenePromptCreditsPerProduct}
        onCompleted={(summary) => {
          setCopySummary(summary);
          setSwitchShopError(null);
        }}
      />

      <ImageZoomLightbox
        open={lightboxIndex !== null}
        images={images.map((img, idx) => ({
          id: img.id,
          url: resolveStudioImageUrl(img),
          label: img.variation_name || `Image #${idx + 1}`,
          role: img.role,
          isSizing: sizingImageIds.includes(img.id),
          isRef: img.id === selectedRefImageId,
        }))}
        currentIndex={lightboxIndex ?? 0}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onToggleSizing={handleToggleSizingImage}
        onSetRef={handleSetReferenceImage}
      />

      <CatalogActivityToast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}

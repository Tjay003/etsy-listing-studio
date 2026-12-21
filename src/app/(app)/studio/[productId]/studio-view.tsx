"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Sparkles,
  Image as ImageIcon,
  FileText,
  PanelLeft,
  Maximize2,
  Minimize2,
  ZoomIn,
} from "lucide-react";
import { CopywriterPane } from "@/components/studio/copywriter-pane";
import { SceneStudioPane } from "@/components/studio/scene-studio-pane";
import { ImageZoomLightbox } from "@/components/studio/image-zoom-lightbox";
import {
  ListingRailContent,
  type StudioRailProduct,
} from "@/components/studio/listing-rail";
import { ScrapedDetailsModal } from "@/components/scraped-details-modal";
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
  const [activeTab, setActiveTab] = useState<"scene" | "photos">("scene");
  const [sceneVariants, setSceneVariants] = useState<SceneVariantRecord[]>(
    variants || []
  );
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
  const [desktopRailOpen, setDesktopRailOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [focusModalOpen, setFocusModalOpen] = useState(false);
  const [railItems, setRailItems] = useState<StudioRailProduct[]>(railProducts);
  const [productStatus, setProductStatus] = useState<string>(
    product.status ?? "draft"
  );
  const [isUpdatingListed, setIsUpdatingListed] = useState(false);
  const [listedError, setListedError] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    setRailItems(railProducts);
  }, [railProducts]);

  useEffect(() => {
    setProductStatus(product.status ?? "draft");
    setListedError(null);
  }, [product.id, product.status]);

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
    if (!mobileDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileDrawerOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileDrawerOpen]);

  useEffect(() => {
    if (!focusModalOpen || lightboxIndex !== null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocusModalOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [focusModalOpen, lightboxIndex]);

  const handleToggleListingsRail = () => {
    if (typeof window !== "undefined" && window.innerWidth >= 1280) {
      setDesktopRailOpen((prev) => !prev);
    } else {
      setMobileDrawerOpen((prev) => !prev);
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

  const renderStudioWorkspace = () => (
    <div className="flex-1 min-w-0 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Pane: Visual Assets & Scene Studio (cols 1 to 7) */}
      <section
        aria-label="Visual assets"
        className="min-w-0 lg:col-span-7 flex flex-col gap-5"
      >
        {/* Tabs */}
        <div
          role="tablist"
          className="inline-flex max-w-full flex-wrap rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs self-start"
        >
          <button
            role="tab"
            aria-selected={activeTab === "scene"}
            onClick={() => setActiveTab("scene")}
            className={`inline-flex items-center gap-2 h-10 px-4 font-display text-xs font-bold transition-colors cursor-pointer ${
              activeTab === "scene"
                ? "bg-ink text-bg"
                : "bg-card text-ink hover:bg-bg-2"
            }`}
          >
            <Sparkles size={15} />
            Scene Studio
          </button>
          <button
            role="tab"
            aria-selected={activeTab === "photos"}
            onClick={() => setActiveTab("photos")}
            className={`inline-flex items-center gap-2 h-10 px-4 font-display text-xs font-bold border-l-2 border-line transition-colors cursor-pointer ${
              activeTab === "photos"
                ? "bg-ink text-bg"
                : "bg-card text-ink hover:bg-bg-2"
            }`}
          >
            <ImageIcon size={15} />
            Supplier photos ({images.length})
          </button>
        </div>

        {activeTab === "scene" && (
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
          />
        )}

        {activeTab === "photos" && (
          <div className="rounded-card border-2 border-line bg-card p-4 shadow-hard-sm">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {images.map((img, idx) => (
                <div
                  key={img.id}
                  className="rounded-control border-2 border-line overflow-hidden bg-bg shadow-hard-xs flex flex-col"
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
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-card border border-line font-mono text-[9px] font-bold">
                      {img.role.toUpperCase()}
                    </span>
                    {sizingImageIds.includes(img.id) && (
                      <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-info-bg text-info-fg border border-line font-mono text-[9px] font-bold">
                        📐 SIZING
                      </span>
                    )}
                    <span className="absolute bottom-1 right-1 inline-flex h-6 w-6 items-center justify-center rounded border border-line bg-card/90 text-ink opacity-0 group-hover:opacity-100 transition-opacity">
                      <ZoomIn size={12} aria-hidden="true" />
                    </span>
                  </div>
                  <div className="p-2 border-t-2 border-line text-[11px] font-display flex items-center justify-between gap-1.5">
                    <span className="truncate text-muted">
                      {img.variation_name || `Image #${idx + 1}`}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleSizingImage(img.id)}
                        title="Pin as sizing/dimension chart for full-res AI zoom-in"
                        className={`px-1.5 py-0.5 rounded border border-line font-bold cursor-pointer ${
                          sizingImageIds.includes(img.id)
                            ? "bg-info-bg text-info-fg"
                            : "bg-card text-ink hover:bg-bg-2"
                        }`}
                      >
                        📐
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetReferenceImage(img.id)}
                        className={`px-2 py-0.5 rounded border border-line font-bold cursor-pointer ${
                          img.id === selectedRefImageId
                            ? "bg-accent text-accent-on"
                            : "bg-card text-ink hover:bg-bg-2"
                        }`}
                      >
                        {img.id === selectedRefImageId ? "REF" : "Use as ref"}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Right Pane: Vision Copywriter (cols 8 to 12) */}
      <section className="min-w-0 lg:col-span-5">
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
      </section>
    </div>
  );

  return (
    <div className="flex flex-col min-h-[calc(100vh-130px)] bg-bg">
      {/* Top Studio Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-card border-2 border-line bg-card px-4 py-3 sm:px-8 shadow-hard-sm mb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Link
            href="/catalog"
            prefetch={true}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-control border-2 border-line bg-card font-display text-xs font-bold text-ink shadow-hard-xs hover:bg-bg-2"
          >
            <ChevronLeft size={16} /> Catalog
          </Link>
          <span className="font-mono text-xl font-bold tracking-tight">
            {formattedItemNum}
          </span>
          <h1 className="font-display text-lg font-bold text-ink max-w-full sm:max-w-md truncate">
            {product.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Listed on Etsy Toggle */}
          <button
            type="button"
            onClick={() => void handleToggleListed()}
            disabled={isUpdatingListed || Boolean(product.trashed_at)}
            aria-pressed={isListed}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-control border-2 font-display text-xs font-bold shadow-hard-xs transition-colors cursor-pointer focus-ring disabled:opacity-60 disabled:cursor-not-allowed ${
              isListed
                ? "bg-ok-bg text-ok-fg border-line"
                : "bg-card text-ink border-line hover:bg-bg-2"
            }`}
          >
            <Check size={14} aria-hidden="true" />
            <span>Listed on Etsy</span>
          </button>

          {/* Scraped Details Inspector Button */}
          <button
            type="button"
            onClick={() => setScrapedModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control border-2 border-line bg-card font-display text-xs font-bold text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer"
          >
            <FileText size={14} /> Scraped details
          </button>

          {/* Copy to Shop Shortcut */}
          <button
            type="button"
            onClick={() => setCopyModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control border-2 border-line bg-card font-display text-xs font-bold text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer focus-ring"
          >
            <Copy size={14} aria-hidden="true" /> Copy to Shop...
          </button>

          {/* Expand Focus View (Blur Modal) */}
          <button
            type="button"
            data-testid="studio-expand-focus-btn"
            onClick={() => setFocusModalOpen(true)}
            aria-expanded={focusModalOpen}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control border-2 border-line bg-accent font-display text-xs font-bold text-accent-on shadow-hard-xs hover:opacity-90 cursor-pointer focus-ring"
          >
            <Maximize2 size={14} aria-hidden="true" />
            <span>Expand Focus View</span>
          </button>

          {/* Listings Rail Toggle */}
          <button
            type="button"
            onClick={handleToggleListingsRail}
            aria-expanded={desktopRailOpen || mobileDrawerOpen}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-control border-2 border-line font-display text-xs font-bold shadow-hard-xs transition-colors cursor-pointer ${
              desktopRailOpen
                ? "bg-accent-soft text-ink hover:bg-bg-2"
                : "bg-card text-ink hover:bg-bg-2"
            }`}
          >
            <PanelLeft size={14} />
            <span>Listings ({railItems.length})</span>
          </button>

          {/* Previous / Next Product Navigation */}
          <div className="inline-flex rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs">
            {prevProductId ? (
              <Link
                href={`/studio/${prevProductId}`}
                prefetch={true}
                className="w-9 h-8 flex items-center justify-center border-0 text-ink hover:bg-bg-2"
                title="Previous product"
              >
                <ChevronLeft size={16} />
              </Link>
            ) : (
              <span className="w-9 h-8 flex items-center justify-center border-0 text-muted cursor-not-allowed">
                <ChevronLeft size={16} />
              </span>
            )}
            <span className="w-0.5 bg-line h-8" />
            {nextProductId ? (
              <Link
                href={`/studio/${nextProductId}`}
                prefetch={true}
                className="w-9 h-8 flex items-center justify-center border-0 text-ink hover:bg-bg-2"
                title="Next product"
              >
                <ChevronRight size={16} />
              </Link>
            ) : (
              <span className="w-9 h-8 flex items-center justify-center border-0 text-muted cursor-not-allowed">
                <ChevronRight size={16} />
              </span>
            )}
          </div>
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

      {/* Main Studio Area: Collapsible 250px Listing Rail + Two-Column Studio Body */}
      <div className="flex-1 flex min-w-0 items-stretch gap-4">
        {/* Desktop Collapsible Rail (xl+) */}
        {desktopRailOpen && (
          <aside
            aria-label="Studio listings rail"
            className="hidden xl:flex w-[250px] shrink-0 flex-col rounded-card border-2 border-line bg-card shadow-hard-xs overflow-clip"
          >
            <ListingRailContent
              workspaceId={workspaceId}
              products={railItems}
              activeProductId={product.id}
              onProductsApproved={handleRailProductsApproved}
            />
          </aside>
        )}

        {/* Mobile / Tablet Slide-Over Drawer (< xl) */}
        {mobileDrawerOpen && (
          <div className="fixed inset-0 z-50 flex xl:hidden">
            <button
              type="button"
              aria-label="Close listings backdrop"
              onClick={() => setMobileDrawerOpen(false)}
              className="fixed inset-0 bg-ink/40 cursor-pointer"
            />
            <aside
              aria-label="Studio listings drawer"
              className="relative z-10 flex h-full w-[250px] max-w-[85vw] flex-col border-r-2 border-line bg-card shadow-hard-lg"
            >
              <ListingRailContent
                workspaceId={workspaceId}
                products={railItems}
                activeProductId={product.id}
                onNavigate={() => setMobileDrawerOpen(false)}
                onClose={() => setMobileDrawerOpen(false)}
                onProductsApproved={handleRailProductsApproved}
              />
            </aside>
          </div>
        )}

        {/* Main Studio Body: Two Columns */}
        {!focusModalOpen && renderStudioWorkspace()}
      </div>

      {focusModalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-ink/45 backdrop-blur-md p-3 sm:p-6"
          onClick={() => setFocusModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Expanded listing focus view"
            className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-card border-2 border-line bg-bg shadow-hard-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line bg-card px-4 py-3 sm:px-6">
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
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              {renderStudioWorkspace()}
            </div>
          </div>
        </div>
      )}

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
    </div>
  );
}

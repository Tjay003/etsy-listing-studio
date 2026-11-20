"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Image as ImageIcon,
  Grid,
  Store,
  FileText,
  PanelLeft,
} from "lucide-react";
import { CopywriterPane } from "@/components/studio/copywriter-pane";
import { SceneStudioPane } from "@/components/studio/scene-studio-pane";
import {
  ListingRailContent,
  type StudioRailProduct,
} from "@/components/studio/listing-rail";
import { ScrapedDetailsModal } from "@/components/scraped-details-modal";
import type { SceneVariantRecord } from "@/services/scene-generation-service";
import type { ListingDraftRecord, JobRecord } from "@/services/copywriting-service";
import { formatItemNumber } from "@/lib/domain/item-numbering";
import type { AiCapabilities } from "@/lib/feature-flags";

export type { StudioRailProduct };

export interface StudioViewProps {
  workspaceId: string;
  copywritingMode: "cli_queue" | "direct_api";
  billingEnabled?: boolean;
  aiCapabilities?: AiCapabilities;
  product: any;
  images: any[];
  drafts: ListingDraftRecord[];
  variants?: SceneVariantRecord[];
  activeJob?: JobRecord | null;
  shopProfile?: any;
  prevProductId?: string | null;
  nextProductId?: string | null;
  railProducts?: StudioRailProduct[];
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

export function StudioView({
  workspaceId,
  copywritingMode,
  billingEnabled = false,
  aiCapabilities,
  product,
  images,
  drafts,
  variants,
  activeJob,
  shopProfile,
  prevProductId,
  nextProductId,
  railProducts = [],
}: StudioViewProps) {
  const [activeTab, setActiveTab] = useState<"scene" | "photos" | "sheet">(
    "scene"
  );
  const [selectedRefImageId, setSelectedRefImageId] = useState<string | null>(
    product.reference_image_id || images[0]?.id || null
  );
  const [activeProvider, setActiveProvider] = useState<
    "gpt-image" | "nanobanana"
  >("gpt-image");
  const [strictLock, setStrictLock] = useState(true);
  const [selectedScene, setSelectedScene] = useState<string>("marble");
  const [scrapedModalOpen, setScrapedModalOpen] = useState(false);
  const [desktopRailOpen, setDesktopRailOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileDrawerOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileDrawerOpen]);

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

  return (
    <div className="flex flex-col min-h-[calc(100vh-65px)] bg-bg">
      {/* Top Studio Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line bg-card px-4 py-3 sm:px-8">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Link
            href="/catalog"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-control border-2 border-line bg-card font-display text-xs font-bold text-ink shadow-hard-xs hover:bg-bg-2"
          >
            <ChevronLeft size={16} /> Catalog
          </Link>
          <span className="font-mono text-xl font-bold tracking-tight">
            #{formattedItemNum}
          </span>
          <h1 className="font-display text-lg font-bold text-ink max-w-full sm:max-w-md truncate">
            {product.title}
          </h1>
          <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full border border-line bg-[#E0E8FD] text-[#1E3A8A] font-mono text-[11px] font-bold">
            v{drafts[0]?.version || 1} · {drafts[0]?.review_status || "Needs review"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Scraped Details Inspector Button */}
          <button
            type="button"
            onClick={() => setScrapedModalOpen(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control border-2 border-line bg-card font-display text-xs font-bold text-ink shadow-hard-xs hover:bg-bg-2 cursor-pointer"
          >
            <FileText size={14} /> Scraped details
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
            <span>Listings ({railProducts.length})</span>
          </button>

          {/* Previous / Next Product Navigation */}
          <div className="inline-flex rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs">
            {prevProductId ? (
              <Link
                href={`/studio/${prevProductId}`}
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

          {/* Shop Name Pill */}
          <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-control border-2 border-line bg-bg-2 font-display text-xs font-bold text-ink">
            <Store size={14} /> Shop: {shopProfile?.shop_name || "My Shop"}
          </span>
        </div>
      </header>

      {/* Main Studio Area: Collapsible 250px Listing Rail + Two-Column Studio Body */}
      <div className="flex-1 flex min-w-0 items-stretch">
        {/* Desktop Collapsible Rail (xl+) */}
        {desktopRailOpen && (
          <aside
            aria-label="Studio listings rail"
            className="hidden xl:flex w-[250px] shrink-0 flex-col border-r-2 border-line bg-card"
          >
            <ListingRailContent
              products={railProducts}
              activeProductId={product.id}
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
                products={railProducts}
                activeProductId={product.id}
                onNavigate={() => setMobileDrawerOpen(false)}
                onClose={() => setMobileDrawerOpen(false)}
              />
            </aside>
          </div>
        )}

        {/* Main Studio Body: Two Columns */}
        <div className="flex-1 min-w-0 grid grid-cols-1 lg:grid-cols-12 gap-6 p-4 sm:p-6 lg:p-8 items-start">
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
            <button
              role="tab"
              aria-selected={activeTab === "sheet"}
              onClick={() => setActiveTab("sheet")}
              className={`inline-flex items-center gap-2 h-10 px-4 font-display text-xs font-bold border-l-2 border-line transition-colors cursor-pointer ${
                activeTab === "sheet"
                  ? "bg-ink text-bg"
                  : "bg-card text-ink hover:bg-bg-2"
              }`}
            >
              <Grid size={15} />
              48-tile contact sheet
            </button>
          </div>

          {activeTab === "scene" && (
            <SceneStudioPane
              workspaceId={workspaceId}
              billingEnabled={billingEnabled}
              aiCapabilities={aiCapabilities}
              product={{
                id: product.id,
                item_number: product.item_number,
                item_number_formatted: formattedItemNum,
                title: product.title,
                reference_image_id: selectedRefImageId,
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
              initialVariants={variants || []}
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
                    <div className="aspect-square relative bg-bg-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={resolveStudioImageUrl(img)}
                        alt={img.role}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-card border border-line font-mono text-[9px] font-bold">
                        {img.role.toUpperCase()}
                      </span>
                    </div>
                    <div className="p-2 border-t-2 border-line text-[11px] font-display flex items-center justify-between">
                      <span className="truncate text-muted">
                        {img.variation_name || `Image #${idx + 1}`}
                      </span>
                      {img.id === selectedRefImageId && (
                        <span className="font-bold text-accent">REF</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === "sheet" && (
            <div className="rounded-card border-2 border-line bg-card p-4 shadow-hard-sm flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="font-display text-xs font-bold uppercase tracking-wider text-ink">
                  Numbered 6-Column Vision Contact Sheet
                </span>
                <span className="font-mono text-xs text-muted">
                  Max 48 images
                </span>
              </div>
              <p className="text-xs text-muted">
                Pre-composited 6-column Sharp JPEG tile sheet containing all product evidence photos numbered #1..#48. Passed directly to multimodal vision models.
              </p>
              <div className="grid grid-cols-6 gap-1.5 p-3 rounded-control border-2 border-line bg-[#e8e1d6]">
                {images.slice(0, 48).map((img, idx) => (
                  <div
                    key={img.id}
                    className="relative aspect-square rounded border border-line overflow-hidden bg-[#f7f4ed]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={resolveStudioImageUrl(img)}
                      alt=""
                      className="w-full h-full object-contain"
                    />
                    <span className="absolute top-1 left-1 px-1 rounded bg-ink text-bg font-mono text-[9px] font-bold">
                      #{idx + 1}
                    </span>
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
              product={product}
            />
          </section>
        </div>
      </div>

      <ScrapedDetailsModal
        isOpen={scrapedModalOpen}
        onClose={() => setScrapedModalOpen(false)}
        workspaceId={workspaceId}
        productId={product.id}
        initialTitle={product.title}
      />
    </div>
  );
}

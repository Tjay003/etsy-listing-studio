"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Image as ImageIcon,
  Grid,
  ShieldCheck,
  Check,
  Store,
  Layers,
  Zap,
} from "lucide-react";
import { CopywriterPane } from "@/components/studio/copywriter-pane";
import type { ListingDraftRecord, JobRecord } from "@/services/copywriting-service";
import { formatItemNumber } from "@/lib/domain/item-numbering";

export interface StudioViewProps {
  workspaceId: string;
  copywritingMode: "cli_queue" | "direct_api";
  product: any;
  images: any[];
  drafts: ListingDraftRecord[];
  activeJob?: JobRecord | null;
  shopProfile?: any;
  prevProductId?: string | null;
  nextProductId?: string | null;
}

export function StudioView({
  workspaceId,
  copywritingMode,
  product,
  images,
  drafts,
  activeJob,
  shopProfile,
  prevProductId,
  nextProductId,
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
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/catalog"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-control border-2 border-line bg-card font-display text-xs font-bold text-ink shadow-hard-xs hover:bg-bg-2"
          >
            <ChevronLeft size={16} /> Catalog
          </Link>
          <span className="font-mono text-xl font-bold tracking-tight">
            #{formattedItemNum}
          </span>
          <h1 className="font-display text-lg font-bold text-ink max-w-md truncate">
            {product.title}
          </h1>
          <span className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full border border-line bg-[#E0E8FD] text-[#1E3A8A] font-mono text-[11px] font-bold">
            v{drafts[0]?.version || 1} · {drafts[0]?.review_status || "Needs review"}
          </span>
        </div>

        <div className="flex items-center gap-3">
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

      {/* Main Studio Body: Two Columns */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 p-4 sm:p-6 lg:p-8 items-start">
        {/* Left Pane: Visual Assets & Scene Studio (cols 1 to 7) */}
        <section
          aria-label="Visual assets"
          className="lg:col-span-7 flex flex-col gap-5"
        >
          {/* Tabs */}
          <div
            role="tablist"
            className="inline-flex rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs self-start"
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
            <>
              {/* Reference Photo Selector */}
              <div className="rounded-card border-2 border-line bg-card p-4 shadow-hard-sm flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-display text-xs font-bold uppercase tracking-wider text-ink">
                    1. Reference Photo{" "}
                    <span className="text-muted normal-case font-normal">
                      · choose the photo best showing product
                    </span>
                  </span>
                  <span className="font-mono text-xs text-muted">
                    {images.filter((i) => i.role === "main").length} MAIN ·{" "}
                    {images.filter((i) => i.role === "variation").length} VAR ·{" "}
                    {images.filter((i) => i.role === "description").length} DESC
                  </span>
                </div>

                <div className="flex gap-2.5 overflow-x-auto pb-2 pt-1">
                  {images.map((img, idx) => {
                    const isSelected = img.id === selectedRefImageId;
                    const displayUrl = img.remote_url || "/placeholder-image.jpg";
                    return (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => handleSetReferenceImage(img.id)}
                        className={`relative shrink-0 w-20 h-20 rounded-control border-2 overflow-hidden cursor-pointer transition-all ${
                          isSelected
                            ? "border-accent ring-2 ring-accent shadow-hard-xs scale-105"
                            : "border-line hover:border-ink opacity-80 hover:opacity-100"
                        }`}
                        title={`Select as reference (${img.role})`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={displayUrl}
                          alt={img.variation_name || `Photo ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <span
                          className={`absolute left-1 bottom-1 px-1 py-0.5 rounded font-mono text-[9px] font-bold border border-line ${
                            isSelected
                              ? "bg-accent text-accent-on"
                              : "bg-card text-ink"
                          }`}
                        >
                          {isSelected ? "REF" : `${img.role.slice(0, 3).toUpperCase()} ${idx + 1}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Provider & Settings Box */}
              <div className="rounded-card border-2 border-line bg-card p-4 shadow-hard-sm flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-display text-xs font-bold uppercase tracking-wider text-ink">
                    2. Provider
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Image provider"
                    className="inline-flex rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs"
                  >
                    <button
                      role="radio"
                      aria-checked={activeProvider === "gpt-image"}
                      onClick={() => setActiveProvider("gpt-image")}
                      className={`h-9 px-3.5 font-display text-xs font-bold flex items-center gap-2 cursor-pointer ${
                        activeProvider === "gpt-image"
                          ? "bg-ink text-bg"
                          : "bg-card text-ink hover:bg-bg-2"
                      }`}
                    >
                      GPT Image 1.5
                      <span className="px-1.5 py-0.5 rounded bg-accent text-accent-on font-mono text-[9px] font-bold">
                        HIGH FIDELITY
                      </span>
                    </button>
                    <button
                      role="radio"
                      aria-checked={activeProvider === "nanobanana"}
                      onClick={() => setActiveProvider("nanobanana")}
                      className={`h-9 px-3.5 font-display text-xs font-bold border-l-2 border-line cursor-pointer ${
                        activeProvider === "nanobanana"
                          ? "bg-ink text-bg"
                          : "bg-card text-ink hover:bg-bg-2"
                      }`}
                    >
                      NanoBanana 2.5
                    </button>
                  </div>

                  <label className="ml-auto inline-flex items-center gap-2 font-display text-xs font-bold cursor-pointer">
                    <ShieldCheck size={16} /> Strict 1:1 Product Lock
                    <input
                      type="checkbox"
                      checked={strictLock}
                      onChange={(e) => setStrictLock(e.target.checked)}
                      className="accent-accent w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>

                {/* Preset Scenes */}
                <div className="flex flex-col gap-2">
                  <span className="font-display text-xs font-bold uppercase tracking-wider text-ink">
                    3. Scene Preset
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { id: "marble", name: "Marble & wood hero" },
                      { id: "lifestyle", name: "Hand-held lifestyle" },
                      { id: "flatlay", name: "Desk flat-lay" },
                      { id: "cozy", name: "Warm daily context" },
                    ].map((scene) => (
                      <button
                        key={scene.id}
                        type="button"
                        onClick={() => setSelectedScene(scene.id)}
                        className={`p-3 rounded-control border-2 text-left font-display text-xs font-bold transition-all cursor-pointer ${
                          selectedScene === scene.id
                            ? "border-line bg-card shadow-hard-sm ring-2 ring-accent"
                            : "border-line bg-bg hover:bg-card"
                        }`}
                      >
                        <div className="h-12 w-full rounded bg-bg-2 mb-2 flex items-center justify-center font-mono text-[10px] text-muted border border-line">
                          {scene.id}
                        </div>
                        <span>{scene.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Generate Button */}
                <div className="flex items-center justify-between pt-2 border-t-2 border-line">
                  <span className="text-xs text-muted font-medium">
                    Creates 4 photorealistic scene variants
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 h-10 px-4 bg-accent text-accent-on font-display text-xs font-bold rounded-control border-2 border-line shadow-hard-xs hover:opacity-90 cursor-pointer"
                  >
                    <Sparkles size={15} />
                    Generate 4 scenes
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-ink text-bg">
                      −16 cr
                    </span>
                  </button>
                </div>
              </div>

              {/* Scene Variants Gallery */}
              <div className="rounded-card border-2 border-line bg-card p-4 shadow-hard-sm flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold uppercase tracking-wider text-ink">
                    Generated Scene Variants
                  </h2>
                  <span className="font-mono text-xs text-muted">
                    0 approved for gallery
                  </span>
                </div>
                <div className="p-8 text-center rounded-control border-2 border-dashed border-line bg-bg font-display text-xs text-muted">
                  No scene variants generated for this product yet. Click &quot;Generate 4 scenes&quot; above to create photorealistic lifestyle scenes.
                </div>
              </div>
            </>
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
                        src={img.remote_url || "/placeholder.jpg"}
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
                      src={img.remote_url || "/placeholder.jpg"}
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
        <section className="lg:col-span-5">
          <CopywriterPane
            workspaceId={workspaceId}
            productId={product.id}
            copywritingMode={copywritingMode}
            initialDrafts={drafts}
            initialActiveJob={activeJob}
            shopProfile={shopProfile}
            product={product}
          />
        </section>
      </div>
    </div>
  );
}

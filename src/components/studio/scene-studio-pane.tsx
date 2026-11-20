"use client";

import React, { useState, useEffect } from "react";
import {
  Wand2,
  Sparkles,
  ShieldCheck,
  Check,
  Lock,
  Download,
  Trash2,
  Columns,
  Image as ImageIcon,
  Grid,
  Loader2,
  AlertCircle,
  ExternalLink,
} from "lucide-react";
import {
  ForensicsAuditModal,
} from "@/components/forensics-audit-modal";
import type { SceneVariantRecord } from "@/services/scene-generation-service";
import type { ImageProviderId } from "@/services/image-provider-adapter";
import type { AiCapabilities } from "@/lib/feature-flags";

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

  // Active Tab
  const [activeTab, setActiveTab] = useState<"studio" | "photos" | "sheet">("studio");

  // Generator Controls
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

  return (
    <section
      aria-label="Visual assets"
      className="flex flex-col gap-4 min-w-0"
      style={{ flex: "55 1 600px" }}
    >
      {/* Visual Asset Tabs */}
      <div
        role="tablist"
        className="flex max-w-full items-center self-start overflow-x-auto rounded-control border bg-card shadow-hard-sm"
      >
        <button
          role="tab"
          aria-selected={activeTab === "studio"}
          onClick={() => setActiveTab("studio")}
          className={`flex h-10 shrink-0 whitespace-nowrap items-center gap-2 px-3.5 text-sm font-bold ${
            activeTab === "studio"
              ? "bg-ink text-bg"
              : "text-ink hover:bg-bg-2"
          }`}
        >
          <Wand2 size={16} />
          Scene Studio
        </button>
        <button
          role="tab"
          aria-selected={activeTab === "photos"}
          onClick={() => setActiveTab("photos")}
          className={`flex h-10 shrink-0 whitespace-nowrap items-center gap-2 border-l px-3.5 text-sm font-semibold ${
            activeTab === "photos"
              ? "bg-ink text-bg"
              : "text-ink hover:bg-bg-2"
          }`}
        >
          <ImageIcon size={16} />
          Supplier photos
          <span className="font-mono text-xs text-muted">
            {images.length}
          </span>
        </button>
        <button
          role="tab"
          aria-selected={activeTab === "sheet"}
          onClick={() => setActiveTab("sheet")}
          className={`flex h-10 shrink-0 whitespace-nowrap items-center gap-2 border-l px-3.5 text-sm font-semibold ${
            activeTab === "sheet"
              ? "bg-ink text-bg"
              : "text-ink hover:bg-bg-2"
          }`}
        >
          <Grid size={16} />
          48-tile contact sheet
        </button>
      </div>

      {activeTab === "studio" && (
        <>
          {/* Generator Workbench Card */}
          <div className="card flex flex-col gap-4 p-4 sm:p-5">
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

            {/* Step 2: Provider & Strict Lock Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border bg-bg-2 p-3">
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <span className="text-sm font-bold text-ink">2. Provider</span>
                <div
                  role="radiogroup"
                  aria-label="Image provider"
                  className="inline-flex max-w-full overflow-x-auto rounded-control border bg-card shadow-hard-sm"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={provider === "openai-gpt-image"}
                    onClick={() => setProvider("openai-gpt-image")}
                    className={`flex h-9 shrink-0 whitespace-nowrap items-center gap-2 px-3 text-xs font-bold transition-colors ${
                      provider === "openai-gpt-image"
                        ? "bg-ink text-bg"
                        : "text-ink hover:bg-bg-2"
                    }`}
                  >
                    GPT Image 1.5
                    <span className="rounded bg-accent px-1.5 py-0.5 font-mono text-[9px] font-bold text-accent-on">
                      HIGH FIDELITY
                    </span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={provider === "google-nanobanana"}
                    onClick={() => setProvider("google-nanobanana")}
                    className={`flex h-9 shrink-0 whitespace-nowrap items-center border-l px-3 text-xs font-bold transition-colors ${
                      provider === "google-nanobanana"
                        ? "bg-ink text-bg"
                        : "text-ink hover:bg-bg-2"
                    }`}
                  >
                    NanoBanana 2.5
                  </button>
                </div>
              </div>

              {/* Strict Product Lock Switch */}
              <label className="flex cursor-pointer select-none items-center gap-2 text-xs font-bold text-ink sm:text-sm">
                <Lock size={15} className="text-ink" />
                Strict 1:1 Product Lock
                <button
                  type="button"
                  role="switch"
                  aria-checked={strictLock}
                  onClick={() => setStrictLock(!strictLock)}
                  className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-line p-0.5 transition-colors ${
                    strictLock ? "bg-accent justify-end" : "bg-card justify-start"
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-ink" />
                </button>
              </label>
            </div>

            {/* Step 3: Presets & Custom Scene Prompt */}
            <div className="flex flex-col gap-2.5">
              <span className="text-sm font-bold text-ink">3. Scene Preset</span>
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

          {/* Scene Variants Gallery Card */}
          <div className="card flex flex-col gap-3.5 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-ink sm:text-lg">Scene variants</h2>
                <span className="font-mono text-xs text-muted">
                  {variants.length} GENERATED · 1024² · SCRUBBED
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
                  No scene variants generated yet. Pick a preset and hit Generate above.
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

                      {/* Clean 0 EXIF / 0 C2PA Forensic Badge */}
                      <button
                        type="button"
                        aria-label="Inspect 0 EXIF / 0 C2PA forensic audit"
                        onClick={() => setAuditVariant(v)}
                        className="absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full border border-ink bg-[#DDF1E4] px-2.5 py-1 font-mono text-[11px] font-bold text-[#14532D] shadow-hard-sm transition-transform hover:scale-105"
                      >
                        <ShieldCheck size={13} className="text-[#14532D]" />
                        🛡️ Clean: 0 EXIF / 0 C2PA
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
        </>
      )}

      {/* Supplier Photos Tab */}
      {activeTab === "photos" && (
        <div className="card flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex items-center justify-between border-b pb-3">
            <h2 className="text-base font-bold text-ink">Supplier Photos Catalog</h2>
            <span className="font-mono text-xs text-muted">
              {images.length} TOTAL ASSETS
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {images.map((img, idx) => {
              const isRef = img.id === selectedReferenceId;
              return (
                <div
                  key={img.id}
                  className={`flex flex-col overflow-hidden rounded-control border-2 bg-card ${
                    isRef ? "border-accent ring-2 ring-accent" : "border-line"
                  }`}
                >
                  <div className="relative aspect-square bg-bg-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={getImageUrl(img)}
                      alt={`Photo ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute bottom-2 left-2 rounded border border-ink bg-white/95 px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
                      {img.role.toUpperCase()}
                    </span>
                  </div>
                  <div className="p-2">
                    <button
                      type="button"
                      onClick={() => handleSelectReference(img.id)}
                      className={`btn w-full min-h-[32px] text-xs font-bold ${
                        isRef ? "btn-primary" : "btn-secondary"
                      }`}
                    >
                      {isRef ? "Active Reference" : "Use as reference"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 48-Tile Contact Sheet Tab */}
      {activeTab === "sheet" && (
        <div className="card flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex items-center justify-between border-b pb-3">
            <h2 className="text-base font-bold text-ink">48-Tile Sharp Contact Sheet</h2>
            <span className="font-mono text-xs text-muted">IN-MEMORY COMPOSITOR</span>
          </div>
          <div className="rounded-control border bg-bg-2 p-8 text-center text-muted">
            <Grid size={36} className="mx-auto mb-2 opacity-40" />
            <p className="text-sm font-semibold">Evidence Sheet Compositor</p>
            <p className="text-xs">
              Combines up to 48 supplier images into a numbered 6-column matrix for AI vision inspection.
            </p>
          </div>
        </div>
      )}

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
    </section>
  );
}

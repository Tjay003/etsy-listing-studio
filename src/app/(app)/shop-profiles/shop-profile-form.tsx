"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useFormStatus } from "react-dom";
import { saveShopProfileAction, type FormState } from "../actions";
import type { ShopProfile } from "@/services/shop-profile-service";
import {
  cloneSceneSlots,
  DEFAULT_SCENE_SLOTS,
  ETSY_6_SCENE_SLOTS,
  type SceneSlotConfig,
} from "@/lib/scene-blueprint";
import {
  findOversizedFile,
  isStorageFullError,
  MAX_UPLOAD_BYTES,
  OVERSIZE_UPLOAD_MESSAGE,
  readJsonOrThrow,
  TOTAL_OVERSIZE_UPLOAD_MESSAGE,
} from "@/lib/single-file-upload";
import { StorageFullNotice } from "@/components/storage-full-notice";
import { submitKeepingEdits } from "@/lib/submit-keeping-edits";
import {
  PRICING_ROUNDING_OPTIONS,
  normalizePricingRounding,
  resolveListingPrice,
  type PricingRounding,
} from "@/lib/domain/pricing";

function Save() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-primary">
      {pending ? "Saving…" : "Save profile"}
    </button>
  );
}

const initial: FormState = {};

export interface CopyableShopSlots {
  id: string;
  shop_name: string;
  scene_slots: SceneSlotConfig[];
}

export default function ShopProfileForm({
  shop,
  otherShops = [],
}: {
  shop: ShopProfile;
  otherShops?: CopyableShopSlots[];
}) {
  const [state, action] = useActionState(saveShopProfileAction.bind(null, shop.id), initial);
  const [sceneTheme, setSceneTheme] = useState(shop.scene_design_theme ?? "");
  const [sceneSlots, setSceneSlots] = useState<SceneSlotConfig[]>(
    shop.scene_slots && shop.scene_slots.length > 0
      ? shop.scene_slots
      : DEFAULT_SCENE_SLOTS
  );
  const [markupMultiplier, setMarkupMultiplier] = useState<string>(
    shop.pricing_markup_multiplier != null ? String(shop.pricing_markup_multiplier) : ""
  );
  const [pricingRounding, setPricingRounding] = useState<PricingRounding>(() =>
    normalizePricingRounding(shop.pricing_rounding)
  );
  const [analyzingTheme, setAnalyzingTheme] = useState(false);
  const [analyzingSlotId, setAnalyzingSlotId] = useState<string | null>(null);
  const [uploadingTemplateSlotId, setUploadingTemplateSlotId] = useState<string | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [copiedSlotsNotice, setCopiedSlotsNotice] = useState<string | null>(null);
  const [storageFull, setStorageFull] = useState<{
    message: string;
    trashUrl: string | null;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const slotFileInputRef = useRef<HTMLInputElement>(null);
  const templateFileInputRef = useRef<HTMLInputElement>(null);
  const pendingSlotIdRef = useRef<string | null>(null);
  const pendingTemplateSlotIdRef = useRef<string | null>(null);

  useEffect(() => {
    setSceneTheme(shop.scene_design_theme ?? "");
    setSceneSlots(
      shop.scene_slots && shop.scene_slots.length > 0
        ? shop.scene_slots
        : DEFAULT_SCENE_SLOTS
    );
    setMarkupMultiplier(
      shop.pricing_markup_multiplier != null ? String(shop.pricing_markup_multiplier) : ""
    );
    setPricingRounding(normalizePricingRounding(shop.pricing_rounding));
    setAnalyzeError(null);
    setCopiedSlotsNotice(null);
  }, [
    shop.id,
    shop.scene_design_theme,
    shop.scene_slots,
    shop.pricing_markup_multiplier,
    shop.pricing_rounding,
  ]);

  async function analyzeFilesToTheme(selected: FileList): Promise<string> {
    if (selected.length > 4) {
      throw new Error("Please select up to 4 inspiration images.");
    }
    const files = Array.from(selected);
    // All images travel in one request, which Vercel caps at 4.5 MB.
    if (findOversizedFile(files)) throw new Error(OVERSIZE_UPLOAD_MESSAGE);
    if (files.reduce((sum, file) => sum + file.size, 0) > MAX_UPLOAD_BYTES) {
      throw new Error(TOTAL_OVERSIZE_UPLOAD_MESSAGE);
    }
    const formData = new FormData();
    for (const file of files) {
      formData.append("files", file);
    }
    const res = await fetch(
      `/api/workspaces/${shop.workspace_id}/shop-profiles/${shop.id}/analyze-theme`,
      { method: "POST", body: formData }
    );
    const data = await readJsonOrThrow<{ theme?: string }>(
      res,
      "Failed to analyze inspiration image"
    );
    if (!data.theme) throw new Error("Failed to analyze inspiration image.");
    return data.theme;
  }

  async function handleInspoUpload(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files;
    if (!selected || selected.length === 0) return;

    setAnalyzingTheme(true);
    setAnalyzeError(null);
    try {
      const theme = await analyzeFilesToTheme(selected);
      setSceneTheme(theme);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : "Failed to analyze inspiration image.");
    } finally {
      setAnalyzingTheme(false);
      event.target.value = "";
    }
  }

  async function handleSlotInspoUpload(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files;
    const slotId = pendingSlotIdRef.current;
    if (!selected || selected.length === 0 || !slotId) return;

    setAnalyzingSlotId(slotId);
    setAnalyzeError(null);
    try {
      const theme = await analyzeFilesToTheme(selected);
      setSceneSlots((prev) =>
        prev.map((s) =>
          s.id === slotId ? { ...s, mode: "custom", prompt: theme } : s
        )
      );
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : "Failed to analyze slot inspiration image.");
    } finally {
      setAnalyzingSlotId(null);
      pendingSlotIdRef.current = null;
      event.target.value = "";
    }
  }

  async function handleSlotTemplateUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const slotId = pendingTemplateSlotIdRef.current;
    if (!file || !slotId) return;

    if (file.size > MAX_UPLOAD_BYTES) {
      setAnalyzeError(OVERSIZE_UPLOAD_MESSAGE);
      event.target.value = "";
      return;
    }

    setUploadingTemplateSlotId(slotId);
    setAnalyzeError(null);
    setStorageFull(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("slotId", slotId);

      const res = await fetch(
        `/api/workspaces/${shop.workspace_id}/shop-profiles/${shop.id}/slot-template`,
        { method: "POST", body: formData }
      );
      const data = await readJsonOrThrow<{ key?: string; fileName?: string }>(
        res,
        "Failed to upload slot template"
      );
      if (!data.key) throw new Error("Failed to upload slot template.");
      setSceneSlots((prev) =>
        prev.map((s) =>
          s.id === slotId
            ? {
                ...s,
                templateImageKey: data.key,
                templateImageName: data.fileName || file.name,
              }
            : s
        )
      );
    } catch (err) {
      if (isStorageFullError(err)) {
        setStorageFull({ message: err.message, trashUrl: err.trashUrl });
      } else {
        setAnalyzeError(
          err instanceof Error ? err.message : "Failed to upload slot template."
        );
      }
    } finally {
      setUploadingTemplateSlotId(null);
      pendingTemplateSlotIdRef.current = null;
      event.target.value = "";
    }
  }

  function updateSlot(id: string, patch: Partial<SceneSlotConfig>) {
    setSceneSlots((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...patch } : s))
    );
  }

  function moveSlot(index: number, delta: -1 | 1) {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= sceneSlots.length) return;
    setSceneSlots((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, item);
      return copy;
    });
  }

  function addSceneSlot() {
    if (sceneSlots.length >= 10) return;
    const nextNum = sceneSlots.length + 1;
    setSceneSlots((prev) => [
      ...prev,
      {
        id: `scene-${Date.now().toString(36).slice(-4)}-${nextNum}`,
        label: `Custom Scene ${nextNum}`,
        mode: "auto",
        prompt: "",
        enabled: true,
      },
    ]);
  }

  function removeSlot(id: string) {
    if (sceneSlots.length <= 1) return;
    setSceneSlots((prev) => prev.filter((s) => s.id !== id));
  }

  const enabledSlotCount = sceneSlots.filter((s) => s.enabled && s.label.trim()).length;
  const parsedPreviewMultiplier =
    markupMultiplier.trim() === "" ? null : Number(markupMultiplier);
  const previewPrice = resolveListingPrice({
    quotationPrice: "18.50",
    markupMultiplier:
      parsedPreviewMultiplier != null && Number.isFinite(parsedPreviewMultiplier) && parsedPreviewMultiplier > 0
        ? parsedPreviewMultiplier
        : null,
    rounding: pricingRounding,
  });

  return (
    <form action={action} onSubmit={submitKeepingEdits(action)} key={shop.id} className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b px-6 py-4">
        <h2 className="text-[22px]">{shop.shop_name}</h2>
      </div>

      <div className="grid gap-5 p-6 md:grid-cols-2">
        <div>
          <label htmlFor="shop_name" className="label">Shop name</label>
          <input id="shop_name" name="shop_name" required defaultValue={shop.shop_name} className="input" />
        </div>
        <div>
          <label htmlFor="tagline" className="label">Tagline</label>
          <input id="tagline" name="tagline" defaultValue={shop.tagline} className="input" />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="brand_profile" className="label">Brand profile &amp; target buyer</label>
          <textarea id="brand_profile" name="brand_profile" rows={3} defaultValue={shop.brand_profile} className="input py-2" placeholder="Who this shop serves, positioning, and key buyer priorities (e.g., everyday commuters, thoughtful gift shoppers)." />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="voice" className="label">Brand voice</label>
          <textarea id="voice" name="voice" rows={3} defaultValue={shop.voice} className="input py-2" placeholder="Talk like a friend who checked the product in hand. Short sentences. No hype words." />
        </div>
        <div>
          <label htmlFor="seo_rules" className="label">SEO title, tags &amp; category rules</label>
          <textarea id="seo_rules" name="seo_rules" rows={4} defaultValue={shop.seo_rules} className="input py-2" placeholder={"Front-load buyer search terms in title\nUse 13 multi-word long-tail tags\nPick the most specific Etsy category"} />
        </div>
        <div>
          <label htmlFor="banned_language" className="label">Banned language (one phrase per line)</label>
          <textarea id="banned_language" name="banned_language" rows={4} defaultValue={shop.banned_language} className="input py-2" placeholder={"best quality\n100% brand new"} />
        </div>
        <div className="md:col-span-2">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="scene_design_theme" className="label mb-0">
              Scene Design Theme / Inspo (I2I Prompt Baseline)
            </label>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleInspoUpload}
                disabled={analyzingTheme}
              />
              <button
                type="button"
                disabled={analyzingTheme}
                onClick={() => fileInputRef.current?.click()}
                className="rounded-control border bg-bg-2 px-3 py-1.5 text-xs font-bold text-ink shadow-hard-sm transition hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-60"
              >
                {analyzingTheme ? "Analyzing…" : "Analyze Inspo Image ($0 CLI)"}
              </button>
            </div>
          </div>
          <textarea
            id="scene_design_theme"
            name="scene_design_theme"
            rows={3}
            value={sceneTheme}
            onChange={(e) => setSceneTheme(e.target.value)}
            className="input py-2"
            placeholder="e.g., Warm morning sunlight, travertine stone surface, linen accents, soft editorial shadows, earthy neutral palette."
          />
          <p className="mt-1 text-xs text-muted">
            Leave blank for default Etsy lifestyle scenes, or upload an inspiration image to auto-generate a reusable aesthetic.
          </p>
          {storageFull && (
            <StorageFullNotice
              message={storageFull.message}
              trashUrl={storageFull.trashUrl}
              className="mt-1"
            />
          )}
          {analyzeError && (
            <p role="alert" className="mt-1 text-xs font-semibold text-danger-fg">
              {analyzeError}
            </p>
          )}

          {/* Scene Slots Blueprint (1–10 Scenes) */}
          <input type="hidden" name="scene_slots" value={JSON.stringify(sceneSlots)} />
          <input
            ref={slotFileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={handleSlotInspoUpload}
            disabled={analyzingSlotId !== null}
          />
          <input
            ref={templateFileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleSlotTemplateUpload}
            disabled={uploadingTemplateSlotId !== null}
          />
          <div className="mt-4 rounded-control border bg-bg-2 p-3.5 shadow-hard-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-ink">
                  Scene Slots Blueprint
                </span>
                <span className="chip border bg-card font-mono text-[11px] text-ink">
                  {enabledSlotCount} / 10 active
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSceneSlots(DEFAULT_SCENE_SLOTS)}
                  className="rounded-control border bg-card px-2.5 py-1 text-xs font-bold text-ink hover:bg-bg transition"
                >
                  Default (4)
                </button>
                <button
                  type="button"
                  onClick={() => setSceneSlots(ETSY_6_SCENE_SLOTS)}
                  className="rounded-control border bg-card px-2.5 py-1 text-xs font-bold text-ink hover:bg-bg transition"
                >
                  Etsy Full (6)
                </button>
                {otherShops.length > 0 && (
                  <select
                    aria-label="Copy scene slots from another shop"
                    value=""
                    onChange={(e) => {
                      const source = otherShops.find((s) => s.id === e.target.value);
                      if (!source) return;
                      const cloned = cloneSceneSlots(source.scene_slots);
                      setSceneSlots(cloned);
                      setCopiedSlotsNotice(
                        `Copied ${cloned.length} slots from ${source.shop_name} — click Save profile to apply.`
                      );
                    }}
                    className="rounded-control border bg-card px-2.5 py-1 text-xs font-bold text-ink focus-ring cursor-pointer"
                  >
                    <option value="">Copy from shop…</option>
                    {otherShops.map((other) => (
                      <option key={other.id} value={other.id}>
                        {other.shop_name} ({other.scene_slots.length})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={sceneSlots.length >= 10}
                  onClick={addSceneSlot}
                  className="rounded-control border bg-ink px-2.5 py-1 text-xs font-bold text-bg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  + Add Scene
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {sceneSlots.map((slot, idx) => (
                <div
                  key={slot.id}
                  className={`flex flex-col gap-2 rounded-control border bg-card p-2.5 ${
                    slot.enabled ? "" : "opacity-60"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Enable ${slot.label || `Scene ${idx + 1}`}`}
                      checked={slot.enabled}
                      onChange={(e) => updateSlot(slot.id, { enabled: e.target.checked })}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <span className="font-mono text-xs font-bold text-muted">
                      #{idx + 1}
                    </span>
                    <input
                      type="text"
                      aria-label={`Scene ${idx + 1} label`}
                      value={slot.label}
                      onChange={(e) => updateSlot(slot.id, { label: e.target.value })}
                      placeholder="Scene name (e.g. Hero Thumbnail)"
                      className="input h-8 min-w-[160px] flex-1 py-1 text-xs font-semibold"
                    />
                    <div className="inline-flex overflow-hidden rounded-control border bg-bg-2">
                      <button
                        type="button"
                        onClick={() => updateSlot(slot.id, { mode: "auto" })}
                        className={`px-2.5 py-1 text-[11px] font-bold transition ${
                          slot.mode === "auto"
                            ? "bg-ink text-bg"
                            : "text-ink hover:bg-bg"
                        }`}
                      >
                        Auto
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSlot(slot.id, { mode: "custom" })}
                        className={`border-l px-2.5 py-1 text-[11px] font-bold transition ${
                          slot.mode === "custom"
                            ? "bg-ink text-bg"
                            : "text-ink hover:bg-bg"
                        }`}
                      >
                        Custom
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Move ${slot.label} up`}
                        disabled={idx === 0}
                        onClick={() => moveSlot(idx, -1)}
                        className="rounded border bg-bg-2 px-1.5 py-1 font-mono text-[11px] font-bold text-ink disabled:opacity-40"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${slot.label} down`}
                        disabled={idx === sceneSlots.length - 1}
                        onClick={() => moveSlot(idx, 1)}
                        className="rounded border bg-bg-2 px-1.5 py-1 font-mono text-[11px] font-bold text-ink disabled:opacity-40"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${slot.label}`}
                        disabled={sceneSlots.length <= 1}
                        onClick={() => removeSlot(slot.id)}
                        className="rounded border bg-bg-2 px-2 py-1 text-[11px] font-bold text-danger-fg disabled:opacity-40"
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  {slot.mode === "custom" && (
                    <div className="flex flex-col gap-1.5 pl-6">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-muted">
                          Custom prompt or slot inspo (overrides Auto for this shot):
                        </span>
                        <button
                          type="button"
                          disabled={analyzingSlotId !== null}
                          onClick={() => {
                            pendingSlotIdRef.current = slot.id;
                            slotFileInputRef.current?.click();
                          }}
                          className="rounded-control border bg-bg-2 px-2 py-1 text-[11px] font-bold text-ink hover:bg-accent-soft disabled:opacity-50"
                        >
                          {analyzingSlotId === slot.id
                            ? "Analyzing…"
                            : "Analyze Inspo ($0 CLI)"}
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        aria-label={`${slot.label} custom prompt`}
                        value={slot.prompt}
                        onChange={(e) => updateSlot(slot.id, { prompt: e.target.value })}
                        placeholder="e.g., Lamp switched ON at twilight casting warm 2700K glow on textured plaster wall, hide cord cleanly."
                        className="input py-1.5 font-mono text-xs"
                      />
                    </div>
                  )}

                  {/* Optional Reusable Template Reference Image (auto-bundled in Flow ZIP) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pl-6 pt-0.5">
                    {slot.templateImageKey ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/storage/${slot.templateImageKey}`}
                          alt={`${slot.label} template`}
                          className="h-7 w-7 rounded border bg-bg-2 object-cover"
                        />
                        <span className="max-w-[220px] truncate font-mono text-[11px] font-semibold text-ink">
                          {slot.templateImageName || "Template attached"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateSlot(slot.id, {
                              templateImageKey: null,
                              templateImageName: null,
                            })
                          }
                          className="rounded border bg-bg-2 px-2 py-0.5 text-[11px] font-bold text-danger-fg hover:bg-danger-bg cursor-pointer"
                        >
                          Remove template
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={uploadingTemplateSlotId !== null}
                        onClick={() => {
                          pendingTemplateSlotIdRef.current = slot.id;
                          templateFileInputRef.current?.click();
                        }}
                        className="rounded-control border border-dashed bg-bg-2 px-2.5 py-1 text-[11px] font-bold text-ink hover:bg-accent-soft disabled:opacity-50 cursor-pointer"
                      >
                        {uploadingTemplateSlotId === slot.id
                          ? "Uploading template…"
                          : "+ Template Ref (Flow ZIP)"}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">
              Auto slots adapt to each product&apos;s Visual Conclusion + your Global Baseline above. Custom slots lock specific shots or angles across your shop.
            </p>
            {copiedSlotsNotice && (
              <p role="status" className="mt-1.5 text-xs font-semibold text-ok-fg">
                {copiedSlotsNotice}
              </p>
            )}
          </div>
        </div>
        <div className="md:col-span-2">
          <div className="flex items-center justify-between">
            <label htmlFor="policy_footer" className="label">Policy footer</label>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" name="require_policy_footer" defaultChecked={shop.require_policy_footer} className="h-5 w-5 accent-[var(--accent)]" />
              Required on every listing
            </label>
          </div>
          <textarea id="policy_footer" name="policy_footer" rows={3} defaultValue={shop.policy_footer} className="input py-2" />
        </div>
        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-control border bg-bg-2 px-4 py-3">
          <input type="hidden" name="google_sheets_webhook_url" value={shop.google_sheets_webhook_url} />
          <div className="text-sm">
            <span className="font-semibold text-ink">Google Sheets webhook</span>
            <span className="ml-2 font-mono text-xs text-muted">
              {shop.google_sheets_webhook_url ? "Configured" : "Not configured"}
            </span>
          </div>
          <Link href="/sheets" className="text-sm font-bold text-accent hover:underline">
            Manage webhook on Sheets &amp; Export →
          </Link>
        </div>

        <div className="md:col-span-2 rounded-control border bg-bg-2 p-4 shadow-hard-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink">Automated Markup Pricing</h3>
              <p className="text-xs text-muted">
                Auto-calculates Sell Price from numeric supplier quotes without changing stored quotes.
              </p>
            </div>
            <span className="font-mono text-xs text-ink" data-testid="pricing-rule-preview">
              {previewPrice
                ? `$18.50 quote → $${previewPrice.formatted} sell price`
                : "No markup rule — sell price stays blank unless overridden"}
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="pricing_markup_multiplier" className="label">
                Markup multiplier
              </label>
              <input
                id="pricing_markup_multiplier"
                name="pricing_markup_multiplier"
                type="number"
                step="0.01"
                min="0.01"
                max="100"
                value={markupMultiplier}
                onChange={(e) => setMarkupMultiplier(e.target.value)}
                placeholder="e.g. 2.5"
                className="input font-mono"
              />
            </div>
            <div>
              <label htmlFor="pricing_rounding" className="label">
                Rounding rule
              </label>
              <select
                id="pricing_rounding"
                name="pricing_rounding"
                value={pricingRounding}
                onChange={(e) => setPricingRounding(normalizePricingRounding(e.target.value))}
                className="input"
              >
                {PRICING_ROUNDING_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === "none"
                      ? "Exact (2 decimals)"
                      : opt === "99"
                        ? ".99 ending (e.g. $46.99)"
                        : opt === "95"
                          ? ".95 ending (e.g. $46.95)"
                          : "Whole dollar (nearest integer)"}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <details className="group md:col-span-2 rounded-control border bg-bg-2 shadow-hard-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-bold select-none [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block font-mono text-xs transition-transform group-open:rotate-90">▸</span>
              Advanced Prompt &amp; Numbering
            </span>
            <span className="font-mono text-xs text-muted">Next #{String(shop.next_item_number).padStart(3, "0")}</span>
          </summary>
          <div className="grid gap-5 border-t p-4 md:grid-cols-2">
            <div>
              <label htmlFor="description_structure" className="label">Description structure</label>
              <textarea id="description_structure" name="description_structure" rows={4} defaultValue={shop.description_structure} className="input py-2" placeholder={"One-line hook from visual facts\nVerified spec bullets\nFit and compatibility\nPolicy footer"} />
            </div>
            <div>
              <label htmlFor="formatting_rules" className="label">Formatting &amp; bullet rules</label>
              <textarea id="formatting_rules" name="formatting_rules" rows={4} defaultValue={shop.formatting_rules} className="input py-2" placeholder={"Short paragraphs (2-3 lines max)\nPlain hyphen (-) spec bullets\nNo ALL-CAPS or excessive emoji"} />
            </div>
            <div>
              <label htmlFor="next_item_number" className="label">Next item number</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-muted">#</span>
                <input id="next_item_number" name="next_item_number" type="number" min={1} defaultValue={shop.next_item_number} className="input pl-7 font-mono" />
              </div>
            </div>
          </div>
        </details>

        <details className="group md:col-span-2 rounded-control border bg-bg-2 shadow-hard-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-bold select-none [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block font-mono text-xs transition-transform group-open:rotate-90">▸</span>
              Enforced Etsy &amp; Evidence Rules
            </span>
            <span className="chip shrink-0 border bg-card text-ink">AUTO-VALIDATED</span>
          </summary>
          <div className="border-t px-4 py-3 text-sm text-muted">
            <p className="mb-2">Enforced automatically on every generated draft before saving:</p>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-xs font-bold text-ink">•</span>
                <span><strong className="text-ink">Title &le; 140 chars</strong> (required Etsy limit)</span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-xs font-bold text-ink">•</span>
                <span><strong className="text-ink">1–13 unique tags &le; 20 chars</strong> each (case-insensitive)</span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-xs font-bold text-ink">•</span>
                <span><strong className="text-ink">Evidence-only claims</strong> grounded in photos or confirmed specs</span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-mono text-xs font-bold text-ink">•</span>
                <span><strong className="text-ink">Zero supplier-leakage phrases</strong> or internal metadata</span>
              </li>
            </ul>
          </div>
        </details>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-bg-2 px-6 py-4">
        <p className="text-sm text-muted">
          {state?.error ? (
            <span role="alert" className="font-semibold text-danger-fg">{state.error}</span>
          ) : state?.saved ? (
            <span role="status" className="font-semibold text-ok-fg">Profile saved.</span>
          ) : (
            "Changes apply to new drafts. Existing versions stay as they are."
          )}
        </p>
        <Save />
      </div>
    </form>
  );
}

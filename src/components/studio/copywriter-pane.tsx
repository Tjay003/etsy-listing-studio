"use client";

import { useState, useTransition, useEffect, useMemo, useId } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Check,
  AlertTriangle,
  RotateCcw,
  Tag,
  X,
  FileText,
  ChevronDown,
  Layers,
  Terminal,
  Download,
  Sheet,
  Activity,
  Save,
  ShieldCheck,
  Loader2,
  Copy,
} from "lucide-react";
import type {
  CopywritingResultDraftV1,
  EvidenceKind,
  ListingValidationIssueV1,
} from "@/lib/domain/contracts";
import { validateCopywritingDraft } from "@/lib/domain/contracts";
import { evaluateListingQuality } from "@/lib/copywriting/quality-eval";
import { evaluateSiblingOverlap } from "@/lib/copywriting/sibling-overlap";
import { checklistItems } from "@/lib/copywriting/checklist";
import type {
  AuditPolishResult,
  ListingDraftRecord,
  JobRecord,
} from "@/services/copywriting-service";
import type { SiblingDraftContext } from "@/services/sibling-context-service";
import { parseProgressMessage } from "@/lib/copywriting/cli-logs";
import { buildRetryRequest } from "@/lib/job-retry";
import { resyncSheetRow, sheetResyncToast } from "@/lib/sheets-resync-client";
import { listingExportToast } from "@/lib/export/listing-export";
import { CopywriterFlowModal } from "./copywriter-flow-modal";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { resolveStatusAfterDraftApproval } from "@/lib/domain/listed-status";
import {
  formatAutoPriceBadge,
  formatSellPriceDisplay,
  normalizePricingRounding,
  resolveListingPrice,
  type PricingRounding,
} from "@/lib/domain/pricing";

export interface CopywriterPaneProps {
  workspaceId: string;
  productId: string;
  copywritingMode: "cli_queue" | "direct_api";
  billingEnabled?: boolean;
  copywritingApiEnabled?: boolean;
  initialDrafts: ListingDraftRecord[];
  initialActiveJob?: JobRecord | null;
  shopProfile?: {
    shop_name?: string;
    banned_language?: string;
    policy_footer?: string;
    require_policy_footer?: boolean;
    pricing_markup_multiplier?: number | null;
    pricing_rounding?: PricingRounding | string;
  };
  product?: {
    quotation_price?: string | null;
    custom_listing_price?: string | null;
    status?: string | null;
  };
  siblingDrafts?: SiblingDraftContext[];
  onDraftApproved?: (draft: ListingDraftRecord) => void;
}

export function CopywriterPane({
  workspaceId,
  productId,
  copywritingMode,
  billingEnabled = false,
  copywritingApiEnabled = true,
  initialDrafts,
  initialActiveJob,
  shopProfile,
  product,
  siblingDrafts,
  onDraftApproved,
}: CopywriterPaneProps) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<ListingDraftRecord[]>(initialDrafts);
  const [selectedVersionIndex, setSelectedVersionIndex] = useState<number>(0);
  const [activeJob, setActiveJob] = useState<JobRecord | null>(
    initialActiveJob || null
  );
  const [isFlowModalOpen, setIsFlowModalOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  // Active tweak form state
  const [activeTweakField, setActiveTweakField] = useState<
    "title" | "description" | "tags" | "category" | null
  >(null);
  const [tweakInstruction, setTweakInstruction] = useState("");
  const [copiedField, setCopiedField] = useState<
    "title" | "category" | "description" | "tags" | null
  >(null);

  async function handleCopyField(
    field: "title" | "category" | "description" | "tags",
    text: string
  ) {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard permission errors
    }
  }

  // Filter for Evidence Ledger
  const [ledgerFilter, setLedgerFilter] = useState<string>("all");

  // Quotation price & custom sell price override state
  const [quotationPrice, setQuotationPrice] = useState<string>(
    product?.quotation_price ?? ""
  );
  const [customListingPrice, setCustomListingPrice] = useState<string>(
    product?.custom_listing_price ?? ""
  );
  const [editingSellPrice, setEditingSellPrice] = useState<boolean>(false);
  const [sellPriceDraft, setSellPriceDraft] = useState<string>("");
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isSavingDraft, setIsSavingDraft] = useState<boolean>(false);
  // Drafts whose approval was revoked by a manual edit in this session.
  const [editedSinceApproval, setEditedSinceApproval] = useState<Set<string>>(
    () => new Set()
  );
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  /** Listing Export progress text; non-null while an export runs. */
  const [packProgress, setPackProgress] = useState<string | null>(null);
  const [creditsExhaustedBanner, setCreditsExhaustedBanner] = useState<string | null>(
    null
  );
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [lastAudit, setLastAudit] = useState<AuditPolishResult["audit"] | null>(null);

  // Active draft selection
  const currentDraft = drafts[selectedVersionIndex] || null;

  // Ids that tie each visible field heading to its input (label htmlFor)
  const fieldId = useId();

  // Local editable draft state for instant live editing & validation
  const [title, setTitle] = useState(currentDraft?.title || "");
  const [description, setDescription] = useState(
    currentDraft?.description || ""
  );
  const [category, setCategory] = useState(currentDraft?.category || "");
  const [tags, setTags] = useState<string[]>(currentDraft?.tags || []);
  const [newTagInput, setNewTagInput] = useState("");

  // Sync state when active draft changes
  useEffect(() => {
    if (currentDraft) {
      setTitle(currentDraft.title);
      setDescription(currentDraft.description);
      setCategory(currentDraft.category);
      setTags(currentDraft.tags || []);
    } else {
      setTitle("");
      setDescription("");
      setCategory("");
      setTags([]);
    }
    setLastAudit(null);
  }, [currentDraft]);

  const qualityReport = useMemo(
    () =>
      evaluateListingQuality({
        title,
        description,
        tags,
        category,
        evidenceCount: currentDraft?.evidence?.length ?? 0,
        policyFooter: shopProfile?.policy_footer,
        requirePolicyFooter: shopProfile?.require_policy_footer,
      }),
    [
      title,
      description,
      tags,
      category,
      currentDraft?.evidence?.length,
      shopProfile?.policy_footer,
      shopProfile?.require_policy_footer,
    ]
  );

  const siblingOverlap = useMemo(
    () => evaluateSiblingOverlap({ title, tags }, siblingDrafts),
    [title, tags, siblingDrafts]
  );

  const handleAuditPolish = async () => {
    if (!currentDraft || isAuditing) return;
    setIsAuditing(true);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/${productId}/drafts/${currentDraft.id}/audit-polish`,
        { method: "POST" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(`Error: ${data.error || "Audit & Polish failed"}`);
        return;
      }
      if (data.audit) {
        setLastAudit(data.audit as AuditPolishResult["audit"]);
        setScorecardOpen(true);
      }
      if (data.draft) {
        const polishedDraft = data.draft as ListingDraftRecord;
        setDrafts((prev) => [polishedDraft, ...prev]);
        setSelectedVersionIndex(0);
        showToast(
          `Polished to v${polishedDraft.version} (Judge ${data.audit?.score ?? "--"}/100)`
        );
      } else {
        showToast(
          `Judge score: ${data.audit?.score ?? "--"}/100 — already high-ticket ready`
        );
      }
      startTransition(() => router.refresh());
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Audit & Polish failed");
    } finally {
      setIsAuditing(false);
    }
  };

  const isDirty = currentDraft
    ? title !== currentDraft.title ||
      description !== currentDraft.description ||
      category !== currentDraft.category ||
      JSON.stringify(tags) !== JSON.stringify(currentDraft.tags || [])
    : Boolean(
        title.trim() || description.trim() || category.trim() || tags.length > 0
      );

  // Show temporary toast
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Poll for job updates if there is an active processing/queued job
  useEffect(() => {
    if (
      !activeJob ||
      activeJob.status === "completed" ||
      activeJob.status === "failed" ||
      activeJob.status === "cancelled"
    ) {
      return;
    }

    const interval = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/workspaces/${workspaceId}/jobs/${activeJob.id}`
        );
        if (res.ok) {
          const data = await res.json();
          if (data.job) {
            setActiveJob(data.job);
            if (data.job.status === "completed") {
              // Refresh drafts
              const draftsRes = await fetch(
                `/api/workspaces/${workspaceId}/products/${productId}/drafts`
              );
              if (draftsRes.ok) {
                const draftsData = await draftsRes.json();
                setDrafts(draftsData.drafts || []);
                setSelectedVersionIndex(0);
                showToast("New listing draft version ready!");
              }
            }
          }
        }
      } catch {
        // ignore polling errors
      }
    }, 2000);

    return () => clearInterval(interval);
  }, [activeJob, workspaceId, productId]);

  // Compute live validation issues
  const liveIssues: ListingValidationIssueV1[] = validateCopywritingDraft(
    {
      listing: {
        title,
        description,
        tags,
        category,
        price: null,
      },
    },
    { bannedLanguage: shopProfile?.banned_language }
  );

  const hasBlockingIssues = liveIssues.some((i) => i.severity === "blocking");
  const checklist = checklistItems(liveIssues);

  // Handler: Reset all built versions, jobs, and scenes for this product
  // Runs only from the ConfirmDialog's Confirm button.
  const handleResetVersions = async () => {
    setIsResetting(true);
    try {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/products/reset`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: [productId] }),
        }
      );

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(`Error: ${data.error || "Failed to reset versions"}`);
        return;
      }

      setDrafts([]);
      setActiveJob(null);
      setSelectedVersionIndex(0);
      setTitle("");
      setDescription("");
      setTags([]);
      showToast("Reset versions, jobs, and scenes.");
      startTransition(() => {
        router.refresh();
      });
    } catch (e: any) {
      showToast(`Error: ${e.message}`);
    } finally {
      setIsResetting(false);
    }
  };

  // Helper: handle enqueue/tweak error responses uniformly
  const handleJobEnqueueError = async (res: Response, fallbackMsg: string) => {
    const err = await res.json().catch(() => ({}));
    if (res.status === 402 || err.code === "INSUFFICIENT_CREDITS") {
      setCreditsExhaustedBanner(
        "0 credits remaining in your Credit Wallet. Request a Credit Grant or connect your Local Subscription Worker in Settings to continue at $0."
      );
      return;
    }
    showToast(`Error: ${err.error || fallbackMsg}`);
  };

  // Handler: Enqueue initial or regenerate copywriting job
  const handleRegenerate = async () => {
    setCreditsExhaustedBanner(null);
    startTransition(async () => {
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId,
            kind: "copywriting.create",
            instruction: "Vision-first SEO copywriting",
          }),
        });

        if (!res.ok) {
          await handleJobEnqueueError(res, "Failed to enqueue job");
          return;
        }

        const data = await res.json();
        setActiveJob(data.job);
        showToast(
          copywritingMode === "direct_api"
            ? "Direct API job executed!"
            : "Job queued for CLI worker ($0 API cost)"
        );

        // If completed right away (direct_api)
        if (data.job?.status === "completed") {
          const draftsRes = await fetch(
            `/api/workspaces/${workspaceId}/products/${productId}/drafts`
          );
          if (draftsRes.ok) {
            const draftsData = await draftsRes.json();
            setDrafts(draftsData.drafts || []);
            setSelectedVersionIndex(0);
          }
        }
      } catch (e: any) {
        showToast(`Error: ${e.message}`);
      }
    });
  };

  // Handler: Retry a failed job by enqueueing a fresh copy of it
  const handleRetryJob = async (failed: JobRecord) => {
    setCreditsExhaustedBanner(null);
    startTransition(async () => {
      try {
        // Keeps the failed job's mode: a Cloud job retries in Cloud, not on the worker queue.
        const retry = buildRetryRequest(workspaceId, failed);
        const res = await fetch(retry.url, retry.init);

        if (!res.ok) {
          await handleJobEnqueueError(res, "Failed to retry job");
          return;
        }

        const data = await res.json();
        setActiveJob(data.job);
        showToast("Job re-queued.");

        if (data.job?.status === "completed") {
          const draftsRes = await fetch(
            `/api/workspaces/${workspaceId}/products/${productId}/drafts`
          );
          if (draftsRes.ok) {
            const draftsData = await draftsRes.json();
            setDrafts(draftsData.drafts || []);
            setSelectedVersionIndex(0);
          }
        }
      } catch (e: any) {
        showToast(`Error: ${e.message}`);
      }
    });
  };

  // Handler: Trigger targeted field tweak
  const handleTriggerTweak = async (field: "title" | "description" | "tags" | "category") => {
    if (!tweakInstruction.trim()) {
      showToast("Please enter an instruction for this tweak.");
      return;
    }

    setCreditsExhaustedBanner(null);
    startTransition(async () => {
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId,
            kind: "copywriting.tweak",
            parentDraftId: currentDraft?.id,
            targetFields: [field],
            instruction: tweakInstruction.trim(),
          }),
        });

        if (!res.ok) {
          await handleJobEnqueueError(res, "Failed to trigger tweak");
          return;
        }

        const data = await res.json();
        setActiveJob(data.job);
        setActiveTweakField(null);
        setTweakInstruction("");
        showToast(`Tweak job queued for ${field}!`);

        if (data.job?.status === "completed") {
          const draftsRes = await fetch(
            `/api/workspaces/${workspaceId}/products/${productId}/drafts`
          );
          if (draftsRes.ok) {
            const draftsData = await draftsRes.json();
            setDrafts(draftsData.drafts || []);
            setSelectedVersionIndex(0);
          }
        }
      } catch (e: any) {
        showToast(`Error: ${e.message}`);
      }
    });
  };

  // Handler: Save manual edits to current draft (or create v1 if no drafts exist)
  const handleSaveDraft = async (): Promise<ListingDraftRecord | null> => {
    setIsSavingDraft(true);
    try {
      const endpoint = currentDraft
        ? `/api/workspaces/${workspaceId}/products/${productId}/drafts/${currentDraft.id}`
        : `/api/workspaces/${workspaceId}/products/${productId}/drafts`;
      const method = currentDraft ? "PATCH" : "POST";

      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description, category, tags }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.draft) {
        showToast(`Error: ${data.error || "Failed to save draft changes"}`);
        return null;
      }

      const savedDraft = data.draft as ListingDraftRecord;
      if (currentDraft) {
        setDrafts((prev) =>
          prev.map((d) => (d.id === savedDraft.id ? savedDraft : d))
        );
      } else {
        setDrafts((prev) => [savedDraft, ...prev]);
        setSelectedVersionIndex(0);
      }
      if (data.reapprovalRequired) {
        setEditedSinceApproval((prev) => new Set(prev).add(savedDraft.id));
        showToast("Edited — approve again");
      } else {
        showToast("Draft changes saved");
      }
      return savedDraft;
    } catch (e: any) {
      showToast(`Error: ${e.message || "Failed to save draft changes"}`);
      return null;
    } finally {
      setIsSavingDraft(false);
    }
  };

  // Handler: Cancel unsaved manual edits
  const handleCancelEdits = () => {
    if (currentDraft) {
      setTitle(currentDraft.title);
      setDescription(currentDraft.description);
      setCategory(currentDraft.category);
      setTags(currentDraft.tags || []);
    } else {
      setTitle("");
      setDescription("");
      setCategory("");
      setTags([]);
    }
    setNewTagInput("");
    showToast("Changes discarded");
  };

  // Saves product fields; throws with the server's message so callers can tell the seller.
  // `sheetResync` is true when a price change marked this listing's sheet row pending.
  const saveProductFields = async (
    patch: Record<string, unknown>
  ): Promise<{ sheetResync: boolean }> => {
    const res = await fetch(`/api/workspaces/${workspaceId}/products/${productId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    const data = await res.json().catch(() => ({}));
    return { sheetResync: data?.sheetResync === true };
  };

  // Re-sends this listing's row to its sheet in the background and reports it.
  const runSheetResync = async () => {
    const result = await resyncSheetRow(workspaceId, productId);
    showToast(sheetResyncToast(result).title);
  };

  // Handler: Approve draft
  const handleApproveDraft = async () => {
    if (!currentDraft) return;
    let targetDraft = currentDraft;
    if (isDirty) {
      const saved = await handleSaveDraft();
      if (!saved) return;
      targetDraft = saved;
    }
    startTransition(async () => {
      try {
        const res = await fetch(
          `/api/workspaces/${workspaceId}/products/${productId}/drafts/${targetDraft.id}/approve`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reviewNote: "Approved by Operator" }),
          }
        );

        if (!res.ok) {
          const err = await res.json();
          showToast(`Error: ${err.error || "Failed to approve draft"}`);
          return;
        }

        const data = await res.json();
        let sheetResync = data?.sheetResync === true;

        // Mark the product approved and save the price the seller entered. An
        // empty field saves "no price" rather than inventing one.
        try {
          const saved = await saveProductFields({
            quotation_price: quotationPrice.trim() || null,
            status: resolveStatusAfterDraftApproval(product?.status),
          });
          sheetResync = sheetResync || saved.sheetResync;
          showToast(`Version v${currentDraft.version} approved!`);
        } catch (saveErr: any) {
          showToast(
            `Version v${currentDraft.version} approved, but saving the product's price and status failed: ${saveErr.message}`
          );
        }
        if (onDraftApproved) onDraftApproved(data.draft);

        // Update local status
        setDrafts((prev) =>
          prev.map((d) =>
            d.id === currentDraft.id ? { ...d, review_status: "approved" } : d
          )
        );

        // The listing is already in the sheet: update its row once, without
        // blocking the approve flow.
        if (sheetResync) void runSheetResync();
      } catch (e: any) {
        showToast(`Error: ${e.message}`);
      }
    });
  };

  // Handler: Add / remove tag
  const handleRemoveTag = (indexToRemove: number) => {
    setTags((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const handleAddTag = () => {
    const trimmed = newTagInput.trim();
    if (!trimmed) return;
    if (tags.length >= 13) {
      showToast("Etsy limit is 13 tags.");
      return;
    }
    if (trimmed.length > 20) {
      showToast("Tags must be 20 characters or fewer.");
      return;
    }
    if (tags.map((t) => t.toLowerCase()).includes(trimmed.toLowerCase())) {
      showToast("Duplicate tag.");
      return;
    }
    setTags((prev) => [...prev, trimmed]);
    setNewTagInput("");
  };

  // Handler: Sync to Google Sheets
  const handleSyncGoogleSheets = async () => {
    setIsSyncing(true);
    try {
      // Save the price first so the sheet row carries what the seller sees.
      // A price change may mark the row pending; the sync below re-sends it.
      try {
        await saveProductFields({ quotation_price: quotationPrice.trim() || null });
      } catch (saveErr: any) {
        showToast(`Sync stopped: saving the price failed: ${saveErr.message}`);
        return;
      }

      const res = await fetch(`/api/workspaces/${workspaceId}/export/sheets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(`Sync error: ${data.error || "Failed to sync to Google Sheets"}`);
        return;
      }

      showToast(`Synced to Google Sheets tab "${data.sheetName || shopProfile?.shop_name || "Listings"}"!`);
    } catch (e: any) {
      showToast(`Sync error: ${e.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Handler: Listing Export (.zip), built in the browser from JSON + stored photos
  const handleDownloadPack = async () => {
    if (packProgress !== null) return;
    setPackProgress("Preparing export...");
    try {
      const { runListingExport } = await import("@/lib/export/listing-export-client");
      const result = await runListingExport({
        workspaceId,
        productIds: [productId],
        mode: "single",
        onProgress: ({ done, total }) =>
          setPackProgress(total > 0 ? `Adding photo ${Math.min(done + 1, total)} of ${total}` : "Writing listing.xlsx..."),
      });
      showToast(listingExportToast(result, "single").title);
    } catch (e: any) {
      showToast(`Export failed: ${e?.message || "unknown error"}`);
    } finally {
      setPackProgress(null);
    }
  };

  // Filtered evidence items
  const rawEvidence = (currentDraft?.evidence || []) as Array<{
    claim: string;
    field: string;
    value: any;
    kind: EvidenceKind;
    source_path?: string;
    excerpt?: string;
  }>;

  const filteredEvidence = rawEvidence.filter((e) => {
    if (ledgerFilter === "all") return true;
    if (ledgerFilter === "visual") return e.kind === "visual_observation";
    if (ledgerFilter === "printed") return e.kind === "printed_image_fact";
    if (ledgerFilter === "specs") return e.kind === "supplier_fact";
    if (ledgerFilter === "conflicts")
      return e.kind === "conflict" || e.kind === "unknown";
    return true;
  });

  return (
    <section
      aria-label="Vision copywriter"
      className="flex flex-col rounded-card border-2 border-line bg-card shadow-hard-md overflow-hidden"
    >
      {/* Toast Notification */}
      {toastMessage && (
        <div className="bg-ink text-bg px-4 py-2 font-display text-xs font-bold text-center border-b-2 border-line transition-all">
          {toastMessage}
        </div>
      )}

      {/* Header Bar */}
      <div className="flex flex-wrap items-center gap-3 border-b-2 border-line p-3 sm:px-4 bg-bg-2">
        {/* Version Switcher Tabs */}
        {drafts.length > 0 ? (
          <div
            role="tablist"
            aria-label="Draft version"
            className="inline-flex rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs"
          >
            {drafts.map((d, idx) => (
              <button
                key={d.id}
                role="tab"
                aria-selected={idx === selectedVersionIndex}
                onClick={() => setSelectedVersionIndex(idx)}
                className={`h-8 px-3 font-mono text-xs font-bold transition-colors ${
                  idx > 0 ? "border-l-2 border-line" : ""
                } ${
                  idx === selectedVersionIndex
                    ? "bg-ink text-bg"
                    : "bg-card text-ink hover:bg-bg-2"
                }`}
              >
                v{d.version}
              </button>
            ))}
          </div>
        ) : (
          <span className="font-mono text-xs font-bold text-muted">
            No drafts yet
          </span>
        )}

        {/* Status / Timestamp */}
        {currentDraft && (
          <span className="text-xs text-muted font-medium">
            {currentDraft.review_status === "approved" ? (
              <span className="inline-flex items-center gap-1 font-bold text-ok-fg">
                <Check size={13} className="stroke-[3]" /> Approved
              </span>
            ) : (
              <span>
                v{currentDraft.version} ·{" "}
                {editedSinceApproval.has(currentDraft.id)
                  ? "Edited — approve again"
                  : "Needs review"}
              </span>
            )}
          </span>
        )}

        {/* Engine Mode Pill (shown only when a job is actively queued in cli_queue mode) */}
        {copywritingMode === "cli_queue" && activeJob?.status === "queued" && (
          <span
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border-chip border-line font-mono text-[11px] font-bold bg-ok-bg text-ok-fg"
            title="CLI worker mode at $0 API cost. Run `pnpm jobs:worker` in a terminal to process queued jobs."
          >
            <Terminal size={12} /> CLI Queue · $0
          </span>
        )}

        {/* Right-side Header Actions */}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsFlowModalOpen(true)}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 h-9 px-3 bg-card text-ink font-display text-xs font-bold rounded-control border-2 border-line shadow-hard-xs hover:bg-bg transition-all cursor-pointer"
          >
            <Activity size={14} />
            <span>AI Flow</span>
            {activeJob &&
              (activeJob.status === "queued" ||
                activeJob.status === "processing") && (
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-warn-bg text-warn-fg px-1.5 py-0.5 font-mono text-[10px] font-bold">
                  <span className="h-1.5 w-1.5 rounded-full bg-warn-fg animate-pulse" />
                  {activeJob.status === "queued"
                    ? "Queued"
                    : `${activeJob.progress_percent}%`}
                </span>
              )}
            {activeJob?.status === "cancelled" && (
              <span className="inline-flex items-center rounded-full border border-line bg-bg-2 text-muted px-1.5 py-0.5 font-mono text-[10px] font-bold">
                Cancelled
              </span>
            )}
            {activeJob?.status === "failed" && (
              <span className="inline-flex items-center rounded-full border border-line bg-danger-bg text-danger-fg px-1.5 py-0.5 font-mono text-[10px] font-bold">
                Failed
              </span>
            )}
            {activeJob?.status === "completed" && (
              <span className="inline-flex items-center rounded-full border border-line bg-ok-bg text-ok-fg px-1.5 py-0.5 font-mono text-[10px] font-bold">
                Done
              </span>
            )}
          </button>

          {(drafts.length > 0 || Boolean(activeJob)) && (
            <button
              type="button"
              onClick={() => setConfirmResetOpen(true)}
              disabled={isPending || isResetting}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 h-9 px-3 bg-card text-ink font-display text-xs font-bold rounded-control border-2 border-line shadow-hard-xs hover:bg-bg disabled:opacity-50 transition-all cursor-pointer"
              title="Reset draft versions, jobs, and scenes for this product"
            >
              <RotateCcw size={13} className={isResetting ? "animate-spin" : ""} />
              <span>Reset versions</span>
            </button>
          )}

          {/* Regenerate Button */}
          <button
            onClick={handleRegenerate}
            disabled={isPending || activeJob?.status === "processing"}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 h-9 px-3.5 bg-accent text-accent-on font-display text-xs font-bold rounded-control border-2 border-line shadow-hard-xs hover:opacity-90 disabled:opacity-50 transition-all cursor-pointer"
          >
            <Sparkles size={14} />
            {activeJob?.status === "processing"
              ? `${activeJob.progress_stage || "Processing"}...`
              : "Regenerate vision copy"}
          </button>
        </div>
      </div>

      {/* CLI Queue / Direct API Status Banner */}
      {copywritingMode === "cli_queue" && activeJob?.status === "queued" && (
        <div className="bg-bg-2 text-ink border-b-2 border-line px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <span>
            Queued for local CLI ($0). Keep your local worker running in Terminal to process.
          </span>
          <Link
            href="/settings#worker-tutorial"
            className="underline font-bold text-accent hover:opacity-80"
          >
            Need help setting up your local worker? →
          </Link>
        </div>
      )}
      {copywritingMode === "direct_api" && !copywritingApiEnabled && (
        <div className="bg-warn-bg text-warn-fg border-b-2 border-line px-4 py-2 text-xs font-mono font-semibold">
          Direct API mode requires <code>GEMINI_API_KEY</code> or <code>OPENAI_API_KEY</code>. Switch to Local Subscription Worker in Settings for $0 local runs.
          <Link href="/settings#worker-tutorial" className="underline font-bold ml-1">
            Open Settings →
          </Link>
        </div>
      )}
      {creditsExhaustedBanner && (
        <div className="bg-danger-bg text-danger-fg border-b-2 border-line px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono font-semibold">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            {creditsExhaustedBanner}
          </span>
          <div className="flex items-center gap-2">
            <Link
              href="/settings#worker-tutorial"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control border-2 border-line bg-card text-ink font-display text-xs font-bold shadow-hard-xs hover:bg-bg transition-all"
            >
              Connect Local Subscription Worker →
            </Link>
            <button
              type="button"
              onClick={() => setCreditsExhaustedBanner(null)}
              aria-label="Dismiss credits notice"
              className="inline-flex items-center justify-center h-7 w-7 rounded-control border-2 border-line bg-card text-ink hover:bg-bg cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Active Job Progress Banner (if processing) */}
      {activeJob && activeJob.status === "processing" && (
        <div className="bg-warn-bg text-warn-fg border-b-2 border-line px-4 py-2 flex items-center justify-between text-xs font-mono font-bold animate-pulse">
          <span className="flex items-center gap-2">
            <RotateCcw size={13} className="animate-spin" />
            {parseProgressMessage(activeJob.progress_message).summary || "Working on copywriting..."}
          </span>
          <span>{activeJob.progress_percent}%</span>
        </div>
      )}

      {/* Failed Job Banner with Retry */}
      {activeJob && activeJob.status === "failed" && (
        <div
          role="alert"
          className="bg-danger-bg text-danger-fg border-b-2 border-line px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono font-bold"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="break-words">
              Job failed: {activeJob.error || "Unknown error"}
            </span>
          </span>
          <button
            type="button"
            onClick={() => handleRetryJob(activeJob)}
            disabled={isPending}
            className="inline-flex shrink-0 items-center gap-1.5 h-7 px-2.5 rounded-control border-2 border-line bg-card text-ink font-display text-xs font-bold shadow-hard-xs hover:bg-bg disabled:opacity-50 transition-all cursor-pointer"
          >
            <RotateCcw size={12} />
            Retry
          </button>
        </div>
      )}

      {/* Deterministic Validation Summary Bar */}
      {liveIssues.length === 0 ? (
        <div className="flex items-center justify-between px-4 py-2 border-b-2 border-line bg-ok-bg text-ok-fg font-mono text-xs font-bold">
          <span className="inline-flex items-center gap-1.5">
            <Check size={14} className="stroke-[3]" />
            Etsy Ready ✓
          </span>
        </div>
      ) : (
        <div
          className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 border-b-2 border-line font-mono text-xs font-bold ${
            hasBlockingIssues
              ? "bg-danger-bg text-danger-fg"
              : "bg-warn-bg text-warn-fg"
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            {title.length > 0 && title.length <= 140 ? (
              <Check size={14} className="stroke-[3]" />
            ) : (
              <AlertTriangle size={14} className="stroke-[3]" />
            )}
            Title {title.length}/140
          </span>
          <span className="inline-flex items-center gap-1.5">
            {tags.length >= 1 && tags.length <= 13 ? (
              <Check size={14} className="stroke-[3]" />
            ) : (
              <AlertTriangle size={14} className="stroke-[3]" />
            )}
            {tags.length}/13 unique tags ≤ 20
          </span>
          {[checklist.bannedPhrases, checklist.category].map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              {item.ok ? (
                <Check size={14} className="stroke-[3]" />
              ) : (
                <AlertTriangle size={14} className="stroke-[3]" />
              )}
              {item.label}
            </span>
          ))}
        </div>
      )}

      {/* Layer 1 Quality Scorecard + Layer 2 Audit & Polish */}
      {currentDraft && (
        <div className="border-b-2 border-line bg-bg px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                  qualityReport.score >= 85
                    ? "bg-ok-bg text-ok-fg"
                    : qualityReport.score >= 65
                      ? "bg-warn-bg text-warn-fg"
                      : "bg-danger-bg text-danger-fg"
                }`}
              >
                <ShieldCheck size={12} aria-hidden="true" />
                <span>
                  Score {qualityReport.score}/100 · {qualityReport.grade}
                </span>
              </span>

              <button
                type="button"
                aria-expanded={scorecardOpen}
                onClick={() => setScorecardOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-control px-2 py-1 font-mono text-[11px] font-bold text-muted hover:bg-bg-2 hover:text-ink cursor-pointer"
              >
                <span>{scorecardOpen ? "Hide checks" : "Details"}</span>
                <ChevronDown
                  size={12}
                  aria-hidden="true"
                  className={`transition-transform ${scorecardOpen ? "rotate-180" : ""}`}
                />
              </button>
            </div>

            {copywritingApiEnabled && (
              <button
                type="button"
                disabled={isAuditing || isDirty}
                onClick={() => void handleAuditPolish()}
                title={
                  isDirty
                    ? "Save your manual edits first before running Audit & Polish"
                    : "Run LLM-as-a-Judge faithfulness & high-ticket tone audit (~2-4 credits); polishes into a new version if < 85"
                }
                className="btn-secondary min-h-[32px] px-2.5 text-xs"
              >
                {isAuditing ? (
                  <>
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                    <span>Auditing...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={13} aria-hidden="true" />
                    <span>Audit &amp; Polish (Cloud)</span>
                  </>
                )}
              </button>
            )}
          </div>

          {siblingOverlap && (
            <div
              role="status"
              className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control border border-line bg-warn-bg px-2.5 py-1.5 font-mono text-[11px] font-semibold text-warn-fg"
            >
              <AlertTriangle size={13} aria-hidden="true" className="shrink-0" />
              <span>
                High sibling overlap with {siblingOverlap.shopName}:{" "}
                {siblingOverlap.titleOverlapPercent}% title overlap ·{" "}
                {siblingOverlap.sharedTagCount} shared tag
                {siblingOverlap.sharedTagCount === 1 ? "" : "s"}
              </span>
            </div>
          )}

          {scorecardOpen && (
            <div className="mt-2.5 space-y-2.5 border-t border-hair pt-2.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {qualityReport.checks.map((check) => (
                  <div
                    key={check.id}
                    className="flex items-start gap-2 rounded-control border border-line bg-card p-2 text-xs"
                  >
                    {check.passed ? (
                      <Check
                        size={14}
                        aria-hidden="true"
                        className="mt-0.5 shrink-0 text-ok-fg stroke-[3]"
                      />
                    ) : (
                      <AlertTriangle
                        size={14}
                        aria-hidden="true"
                        className="mt-0.5 shrink-0 text-warn-fg"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-display font-bold text-ink">
                        <span>{check.label}</span>
                        <span className="font-mono text-[10px] text-muted">
                          {check.points}/{check.maxPoints}
                        </span>
                      </div>
                      <p className="text-[11px] leading-snug text-muted">
                        {check.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              {lastAudit && (
                <div className="rounded-control border-2 border-line bg-card p-2.5 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold">
                    <span className="text-ink">
                      Cloud Judge: {lastAudit.score}/100
                    </span>
                    <span className="text-muted">
                      Faithfulness {lastAudit.faithfulness} · Tone{" "}
                      {lastAudit.highTicketTone} · SEO {lastAudit.seoAndClarity}
                    </span>
                    {lastAudit.polished && (
                      <span className="rounded-full border border-line bg-ok-bg px-2 py-0.5 text-[10px] text-ok-fg">
                        Polished new version
                      </span>
                    )}
                  </div>
                  {lastAudit.findings.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted">
                      {lastAudit.findings.map((f, idx) => (
                        <li key={idx}>{f}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Form Fields Area */}
      <div className="flex flex-col gap-4 p-4">
        {isDirty && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border-2 border-line bg-warn-bg px-3 py-2 text-xs text-warn-fg shadow-hard-xs">
            <span className="font-mono font-bold">Unsaved changes</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCancelEdits}
                disabled={isSavingDraft}
                className="inline-flex h-7 items-center gap-1 rounded-control border-2 border-line bg-card px-2.5 font-display text-xs font-bold text-ink hover:bg-bg-2 disabled:opacity-50 cursor-pointer"
              >
                <X size={13} />
                <span>Cancel</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveDraft()}
                disabled={isSavingDraft}
                className="inline-flex h-7 items-center gap-1 rounded-control border-2 border-line bg-ink px-2.5 font-display text-xs font-bold text-bg hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Save size={13} />
                <span>{isSavingDraft ? "Saving..." : "Save changes"}</span>
              </button>
            </div>
          </div>
        )}

        {/* Title Section */}
        <div className="group flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor={`${fieldId}-title`}
              className="font-display text-xs font-bold uppercase tracking-wider text-muted"
            >
              Etsy SEO Title
            </label>
            <div className="flex items-center gap-2">
              <span
                className={`font-mono text-xs font-semibold ${
                  title.length > 140 ? "text-danger-fg font-bold" : "text-muted"
                }`}
              >
                {title.length}/140
              </span>
              <button
                type="button"
                onClick={() => void handleCopyField("title", title)}
                disabled={!title.trim()}
                className={`inline-flex items-center gap-1 h-6 px-2 rounded border border-line font-display text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                  copiedField === "title"
                    ? "bg-ok-bg text-ok-fg"
                    : "bg-bg-2 text-ink hover:bg-accent-soft"
                }`}
              >
                {copiedField === "title" ? <Check size={11} /> : <Copy size={11} />}
                {copiedField === "title" ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() =>
                  setActiveTweakField((prev) => (prev === "title" ? null : "title"))
                }
                className="inline-flex items-center gap-1 h-6 px-2 bg-transparent text-muted font-display text-[11px] font-bold rounded border border-transparent opacity-40 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 hover:bg-bg-2 hover:text-ink hover:border-line transition-all cursor-pointer"
              >
                <Sparkles size={11} />
                Tweak
              </button>
            </div>
          </div>
          <textarea
            id={`${fieldId}-title`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            rows={2}
            className="w-full rounded-control border-2 border-line bg-bg p-2.5 font-display text-sm font-semibold text-ink focus-ring resize-vertical focus:border-ink"
            placeholder="SEO title (max 140 characters)"
          />

          {/* Title Tweak Bar */}
          {activeTweakField === "title" && (
            <div className="flex items-center gap-2 p-2 border-2 border-dashed border-line rounded-control bg-accent-soft">
              <Sparkles size={14} className="text-accent-text shrink-0 ml-1" />
              <input
                type="text"
                aria-label="Instruction for title rewrite"
                value={tweakInstruction}
                onChange={(e) => setTweakInstruction(e.target.value)}
                placeholder="E.g. Lead with MagSafe, drop the word Shockproof"
                className="flex-1 min-w-0 bg-transparent text-xs font-medium text-ink focus-ring"
              />
              <button
                type="button"
                onClick={() => handleTriggerTweak("title")}
                disabled={isPending}
                className="h-7 px-3 bg-ink text-bg font-display text-xs font-bold rounded border-0 hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                Make v{(currentDraft?.version || 1) + 1}
              </button>
            </div>
          )}
        </div>

        {/* Category Section */}
        <div className="group flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor={`${fieldId}-category`}
              className="font-display text-xs font-bold uppercase tracking-wider text-muted"
            >
              Category
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopyField("category", category)}
                disabled={!category.trim()}
                className={`inline-flex items-center gap-1 h-6 px-2 rounded border border-line font-display text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                  copiedField === "category"
                    ? "bg-ok-bg text-ok-fg"
                    : "bg-bg-2 text-ink hover:bg-accent-soft"
                }`}
              >
                {copiedField === "category" ? <Check size={11} /> : <Copy size={11} />}
                {copiedField === "category" ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() =>
                  setActiveTweakField((prev) =>
                    prev === "category" ? null : "category"
                  )
                }
                className="inline-flex items-center gap-1 h-6 px-2 bg-transparent text-muted font-display text-[11px] font-bold rounded border border-transparent opacity-40 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 hover:bg-bg-2 hover:text-ink hover:border-line transition-all cursor-pointer"
              >
                Tweak
              </button>
            </div>
          </div>
          <input
            id={`${fieldId}-category`}
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded-control border-2 border-line bg-bg p-2 font-display text-xs font-semibold text-ink focus-ring"
          />

          {activeTweakField === "category" && (
            <div className="flex items-center gap-2 p-2 border-2 border-dashed border-line rounded-control bg-accent-soft">
              <Sparkles size={14} className="text-accent-text shrink-0 ml-1" />
              <input
                type="text"
                aria-label="Instruction for category rewrite"
                value={tweakInstruction}
                onChange={(e) => setTweakInstruction(e.target.value)}
                placeholder="E.g. Switch to Home & Living > Kitchen"
                className="flex-1 min-w-0 bg-transparent text-xs font-medium text-ink focus-ring"
              />
              <button
                type="button"
                onClick={() => handleTriggerTweak("category")}
                disabled={isPending}
                className="h-7 px-3 bg-ink text-bg font-display text-xs font-bold rounded border-0 hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                Make v{(currentDraft?.version || 1) + 1}
              </button>
            </div>
          )}
        </div>

        {/* Buyer-facing Description Section */}
        <div className="group flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor={`${fieldId}-description`}
              className="font-display text-xs font-bold uppercase tracking-wider text-muted"
            >
              Buyer-Facing Description
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold text-muted">
                {description.length} chars
              </span>
              <button
                type="button"
                onClick={() => void handleCopyField("description", description)}
                disabled={!description.trim()}
                className={`inline-flex items-center gap-1 h-6 px-2 rounded border border-line font-display text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                  copiedField === "description"
                    ? "bg-ok-bg text-ok-fg"
                    : "bg-bg-2 text-ink hover:bg-accent-soft"
                }`}
              >
                {copiedField === "description" ? (
                  <Check size={11} />
                ) : (
                  <Copy size={11} />
                )}
                {copiedField === "description" ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() =>
                  setActiveTweakField((prev) =>
                    prev === "description" ? null : "description"
                  )
                }
                className="inline-flex items-center gap-1 h-6 px-2 bg-transparent text-muted font-display text-[11px] font-bold rounded border border-transparent opacity-40 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 hover:bg-bg-2 hover:text-ink hover:border-line transition-all cursor-pointer"
              >
                Tweak
              </button>
            </div>
          </div>
          <textarea
            id={`${fieldId}-description`}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={6}
            className="w-full rounded-control border-2 border-line bg-bg p-2.5 font-display text-xs font-normal leading-relaxed text-ink focus-ring resize-vertical focus:border-ink whitespace-pre-wrap"
            placeholder="Clean, zero-fluff customer-ready description..."
          />

          {activeTweakField === "description" && (
            <div className="flex items-center gap-2 p-2 border-2 border-dashed border-line rounded-control bg-accent-soft">
              <Sparkles size={14} className="text-accent-text shrink-0 ml-1" />
              <input
                type="text"
                aria-label="Instruction for description rewrite"
                value={tweakInstruction}
                onChange={(e) => setTweakInstruction(e.target.value)}
                placeholder="E.g. Emphasize gift packaging and care instructions"
                className="flex-1 min-w-0 bg-transparent text-xs font-medium text-ink focus-ring"
              />
              <button
                type="button"
                onClick={() => handleTriggerTweak("description")}
                disabled={isPending}
                className="h-7 px-3 bg-ink text-bg font-display text-xs font-bold rounded border-0 hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                Make v{(currentDraft?.version || 1) + 1}
              </button>
            </div>
          )}
        </div>

        {/* 13 SEO Tags Section */}
        <div className="group flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="font-display text-xs font-bold uppercase tracking-wider text-muted">
              13 SEO Tags
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold text-muted">
                {tags.length}/13
              </span>
              <button
                type="button"
                onClick={() => void handleCopyField("tags", tags.join(", "))}
                disabled={tags.length === 0}
                title="Copy all tags comma-separated (ready for Etsy tag box)"
                className={`inline-flex items-center gap-1 h-6 px-2 rounded border border-line font-display text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40 ${
                  copiedField === "tags"
                    ? "bg-ok-bg text-ok-fg"
                    : "bg-bg-2 text-ink hover:bg-accent-soft"
                }`}
              >
                {copiedField === "tags" ? <Check size={11} /> : <Copy size={11} />}
                {copiedField === "tags" ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() =>
                  setActiveTweakField((prev) => (prev === "tags" ? null : "tags"))
                }
                className="inline-flex items-center gap-1 h-6 px-2 bg-transparent text-muted font-display text-[11px] font-bold rounded border border-transparent opacity-40 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 hover:bg-bg-2 hover:text-ink hover:border-line transition-all cursor-pointer"
              >
                Tweak
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 p-2 rounded-control border-2 border-line bg-bg min-h-[50px] items-center">
            {tags.map((t, idx) => (
              <span
                key={idx}
                className="inline-flex items-center gap-1.5 h-7 pl-2.5 pr-1 rounded-full border-chip border-line bg-card font-display text-xs font-semibold shadow-hard-xs"
              >
                <span>{t}</span>
                <span className="font-mono text-[10px] text-muted">{t.length}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveTag(idx)}
                  className="w-4 h-4 rounded-full bg-bg-2 hover:bg-danger-bg text-ink hover:text-danger-fg flex items-center justify-center p-0 border-0 cursor-pointer transition-colors"
                  aria-label={`Remove tag ${t}`}
                >
                  <X size={10} />
                </button>
              </span>
            ))}

            {tags.length < 13 && (
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  aria-label="Add tag"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleAddTag()}
                  placeholder="+ Add tag (≤ 20 chars)"
                  className="h-7 px-2 font-display text-xs bg-card border-chip border-line rounded-control focus-ring w-36"
                />
              </div>
            )}
          </div>

          {activeTweakField === "tags" && (
            <div className="flex items-center gap-2 p-2 border-2 border-dashed border-line rounded-control bg-accent-soft">
              <Sparkles size={14} className="text-accent-text shrink-0 ml-1" />
              <input
                type="text"
                aria-label="Instruction for tags rewrite"
                value={tweakInstruction}
                onChange={(e) => setTweakInstruction(e.target.value)}
                placeholder="E.g. Add long-tail keywords for holiday gifting"
                className="flex-1 min-w-0 bg-transparent text-xs font-medium text-ink focus-ring"
              />
              <button
                type="button"
                onClick={() => handleTriggerTweak("tags")}
                disabled={isPending}
                className="h-7 px-3 bg-ink text-bg font-display text-xs font-bold rounded border-0 hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                Make v{(currentDraft?.version || 1) + 1}
              </button>
            </div>
          )}
        </div>

        {/* Collapsible Evidence Ledger */}
        <details className="rounded-control border-2 border-line bg-card overflow-hidden shadow-hard-xs">
          <summary className="flex items-center justify-between p-3 bg-bg-2 cursor-pointer font-display text-xs font-bold uppercase tracking-wider select-none border-b-2 border-line">
            <span className="flex items-center gap-2">
              <FileText size={15} />
              Evidence Ledger
              <span className="font-mono text-[11px] text-muted normal-case font-normal">
                {rawEvidence.length} claims ·{" "}
                {currentDraft?.inspected_images?.length || 0} images inspected
              </span>
            </span>
            <ChevronDown size={15} />
          </summary>

          {/* Filter Pills */}
          <div className="flex flex-wrap gap-1.5 p-2.5 border-b-1.5 border-line bg-bg">
            {[
              { id: "all", label: `All (${rawEvidence.length})` },
              { id: "visual", label: "Visual facts" },
              { id: "printed", label: "Printed on image" },
              { id: "specs", label: "Supplier specs" },
              { id: "conflicts", label: "Conflicts & omitted" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setLedgerFilter(f.id)}
                className={`h-6 px-2.5 rounded-full border-chip border-line font-display text-[11px] font-semibold transition-colors cursor-pointer ${
                  ledgerFilter === f.id
                    ? "bg-ink text-bg"
                    : "bg-card text-ink hover:bg-bg-2"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Ledger Claims List */}
          <div className="divide-y divide-line max-h-56 overflow-y-auto">
            {filteredEvidence.length > 0 ? (
              filteredEvidence.map((e, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 p-2.5 text-xs bg-card hover:bg-bg-2 transition-colors"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-display font-medium text-ink break-words">
                      {e.claim || e.excerpt || JSON.stringify(e.value)}
                    </span>
                    <span className="font-mono text-[10px] text-muted">
                      Field: {e.field} · Kind: {e.kind}
                    </span>
                  </div>
                  <span className="self-start whitespace-nowrap font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border border-line bg-bg-2">
                    {e.source_path || "evidence"}
                  </span>
                </div>
              ))
            ) : (
              <div className="p-4 text-center font-display text-xs text-muted">
                No evidence items match this filter.
              </div>
            )}
          </div>
        </details>
      </div>

      {/* Sticky Bottom Approval & Export Bar */}
      <div className="sticky bottom-0 mt-auto flex flex-wrap items-center gap-3 p-3 sm:px-4 border-t-2 border-line bg-bg-2">
        <label className="flex items-center gap-1.5 h-10 px-3 border-2 border-line rounded-control bg-card shadow-hard-xs w-36">
          <span className="font-display text-xs font-bold text-muted">Price $</span>
          <input
            type="text"
            value={quotationPrice}
            onChange={(e) => setQuotationPrice(e.target.value)}
            className="w-full bg-transparent font-mono text-sm font-bold text-ink focus-ring"
            placeholder="Add price"
          />
        </label>

        {(() => {
          const resolvedSell = resolveListingPrice({
            quotationPrice,
            customListingPrice,
            markupMultiplier: shopProfile?.pricing_markup_multiplier ?? null,
            rounding: normalizePricingRounding(shopProfile?.pricing_rounding),
          });
          const saveCustomSell = async (rawNext: string | null) => {
            const nextVal = rawNext?.trim() || null;
            const prevVal = customListingPrice;
            setCustomListingPrice(nextVal ?? "");
            setEditingSellPrice(false);
            try {
              const saved = await saveProductFields({ custom_listing_price: nextVal });
              showToast(
                nextVal ? `Sell price override saved (${nextVal})` : "Reset sell price to Auto"
              );
              if (saved.sheetResync) void runSheetResync();
            } catch (err: any) {
              setCustomListingPrice(prevVal);
              showToast(`Failed to save sell price: ${err?.message || "Try again"}`);
            }
          };

          if (editingSellPrice) {
            return (
              <div className="flex items-center gap-1.5 h-10 px-2.5 border-2 border-line rounded-control bg-card shadow-hard-xs">
                <span className="font-display text-xs font-bold text-muted">Sell</span>
                <input
                  type="text"
                  value={sellPriceDraft}
                  onChange={(e) => setSellPriceDraft(e.target.value)}
                  className="w-20 bg-transparent font-mono text-xs font-bold text-ink focus-ring"
                  placeholder="Custom sell"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => void saveCustomSell(sellPriceDraft)}
                  className="rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold text-bg cursor-pointer"
                >
                  ✓
                </button>
                <button
                  type="button"
                  onClick={() => setEditingSellPrice(false)}
                  className="text-xs text-muted hover:text-ink cursor-pointer"
                >
                  ✕
                </button>
              </div>
            );
          }

          const formattedSell = resolvedSell
            ? formatSellPriceDisplay(resolvedSell.formatted)
            : "—";

          return (
            <div className="flex items-center gap-1.5 h-10 px-2.5 border-2 border-line rounded-control bg-card shadow-hard-xs">
              <span className="font-display text-xs font-bold text-muted">Sell</span>
              <button
                type="button"
                onClick={() => {
                  setSellPriceDraft(customListingPrice);
                  setEditingSellPrice(true);
                }}
                className="font-mono text-xs font-bold text-ink hover:underline cursor-pointer"
                title="Click to override sell price"
              >
                {formattedSell}
              </button>
              {resolvedSell && (
                <span
                  className={`rounded border border-line px-1.5 py-0.5 text-[10px] font-bold ${
                    resolvedSell.source === "custom"
                      ? "bg-accent-soft text-ink"
                      : "bg-bg-2 text-muted"
                  }`}
                >
                  {resolvedSell.source === "custom"
                    ? "Custom"
                    : formatAutoPriceBadge(shopProfile?.pricing_markup_multiplier)}
                </span>
              )}
              {resolvedSell?.source === "custom" && (
                <button
                  type="button"
                  onClick={() => void saveCustomSell(null)}
                  className="text-muted hover:text-ink cursor-pointer"
                  title="Reset to Auto"
                  aria-label="Reset to Auto"
                >
                  <RotateCcw size={12} />
                </button>
              )}
            </div>
          );
        })()}

        <button
          type="button"
          onClick={handleApproveDraft}
          disabled={!currentDraft || isPending}
          className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 h-10 px-4 bg-accent text-accent-on font-display text-xs font-bold rounded-control border-2 border-line shadow-hard-xs hover:opacity-90 disabled:opacity-50 transition-all cursor-pointer"
        >
          <Check size={16} className="stroke-[3]" />
          Approve v{currentDraft?.version || 1}
        </button>

        <button
          type="button"
          onClick={handleSyncGoogleSheets}
          disabled={isPending || isSyncing || currentDraft?.review_status !== "approved"}
          className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 h-10 px-3 bg-card text-ink font-display text-xs font-bold rounded-control border-2 border-line shadow-hard-xs hover:bg-bg-2 disabled:opacity-50 transition-all cursor-pointer"
          title={
            currentDraft?.review_status === "approved"
              ? "Sync listing to Google Sheets"
              : "Approve this version first"
          }
        >
          <Sheet size={14} />
          {isSyncing ? "Syncing..." : "Sync to Sheet"}
        </button>

        <button
          type="button"
          onClick={() => void handleDownloadPack()}
          disabled={packProgress !== null}
          aria-busy={packProgress !== null}
          className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 h-10 px-3 bg-card text-ink font-display text-xs font-bold rounded-control border-2 border-line shadow-hard-xs hover:bg-bg-2 disabled:opacity-50 transition-all cursor-pointer"
          title="Download listing.xlsx and the gallery photos (.zip)"
        >
          <Download size={14} />
          {packProgress ?? "Pack (.zip)"}
        </button>
      </div>

      <CopywriterFlowModal
        isOpen={isFlowModalOpen}
        onClose={() => setIsFlowModalOpen(false)}
        workspaceId={workspaceId}
        job={activeJob}
        copywritingMode={copywritingMode}
        telemetry={{
          imageCount: currentDraft?.inspected_images?.length ?? 0,
          printedFactsCount: rawEvidence.filter(
            (e) => e.kind === "printed_image_fact"
          ).length,
          conflictsCount:
            currentDraft?.conflicts?.length ??
            rawEvidence.filter((e) => e.kind === "conflict").length,
          titleLength: title.length,
          tagsCount: tags.length,
        }}
        onJobUpdated={(updatedJob) => {
          setActiveJob(updatedJob);
          if (updatedJob.status === "cancelled") {
            showToast("Copywriting job cancelled.");
          }
        }}
      />

      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset versions?"
        description="Reset all generated draft versions, jobs, and scenes for this product? Scraped product details and supplier photos will be preserved."
        confirmLabel="Reset versions"
        tone="danger"
        pending={isResetting}
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={async () => {
          await handleResetVersions();
          setConfirmResetOpen(false);
        }}
      />
    </section>
  );
}

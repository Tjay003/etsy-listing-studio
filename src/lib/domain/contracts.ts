import { z } from "zod";

export const STUDIO_SCHEMA_VERSION = 1 as const;

export type ImageRole = "main" | "description" | "variation";
export type JobKind =
  | "copywriting.create"
  | "copywriting.tweak"
  | "scene.generate"
  | "scene.prompts";
export type JobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled";
export type ReviewStatus = "needs_review" | "approved" | "rejected";
export type EvidenceKind =
  | "supplier_fact"
  | "printed_image_fact"
  | "visual_observation"
  | "conflict"
  | "unknown";

export interface ProductImageV1 {
  id: string;
  role: ImageRole;
  index: number;
  relativePath: string;
  fileName: string;
  exists: boolean;
  alt: string;
  title: string;
  sourceUrl: string;
  imageUrl: string;
}

export type JobProgressMilestoneStage =
  | "queued"
  | "claimed"
  | "context"
  | "evidence"
  | "synthesis"
  | "validation"
  | "completed";

export interface JobProgressMilestone {
  stage: JobProgressMilestoneStage;
  percent: number;
  message: string;
}

export const JOB_PROGRESS_MILESTONES: Record<
  JobProgressMilestoneStage,
  JobProgressMilestone
> = {
  queued: {
    stage: "queued",
    percent: 0,
    message: "Waiting for Copywriting Engine Adapter processing.",
  },
  claimed: {
    stage: "claimed",
    percent: 5,
    message: "Job claimed and initializing.",
  },
  context: {
    stage: "context",
    percent: 15,
    message: "Reading product specs & facts.",
  },
  evidence: {
    stage: "evidence",
    percent: 35,
    message: "Compositing 48-image Sharp contact sheet.",
  },
  synthesis: {
    stage: "synthesis",
    percent: 65,
    message: "Writing SEO title, tags & story.",
  },
  validation: {
    stage: "validation",
    percent: 85,
    message: "Auditing Etsy platform rules & limits.",
  },
  completed: {
    stage: "completed",
    percent: 100,
    message: "Listing version saved.",
  },
};

export interface JobProgressV1 {
  stage: string;
  percent: number;
  message: string;
  updated_at: string;
}

export interface ListingEvidenceV1 {
  id: string;
  field: string;
  value: string | string[] | null;
  kind: EvidenceKind;
  source_path: string | null;
  excerpt: string;
}

export interface ListingWarningV1 {
  code: string;
  severity: "warning" | "blocking";
  field: string | null;
  message: string;
  evidence_ids: string[];
}

export interface ListingValidationIssueV1 {
  code: string;
  field: "title" | "description" | "tags" | "category" | "listing";
  severity: "warning" | "blocking";
  message: string;
}

export interface CopywritingResultDraftV1 {
  listing: {
    title: string;
    description: string;
    tags: string[];
    category: string;
    price: null;
  };
  evidence: ListingEvidenceV1[];
  inspected_images: Array<{
    relative_path: string;
    role: ImageRole;
    purpose: string;
  }>;
  conflicts: string[];
  omitted_fields: string[];
  warnings: ListingWarningV1[];
  notes?: string;
}

export interface CopywritingResultV1 extends CopywritingResultDraftV1 {
  schema_version: typeof STUDIO_SCHEMA_VERSION;
  result_id: string;
  job_id: string;
  product_instance_id: string;
  source_key: string | null;
  metadata_hash: string;
  version: number;
  created_at: string;
  parent_result_id: string | null;
  changed_fields: Array<"title" | "description" | "tags" | "category">;
  validation_issues: ListingValidationIssueV1[];
}

export interface WorkspaceCopywritingSettingsV1 {
  shop_name: string;
  tagline: string;
  brand_profile: string;
  voice: string;
  description_structure: string;
  formatting_rules: string;
  seo_rules: string;
  banned_language: string;
  policy_footer: string;
  require_policy_footer: boolean;
  google_sheets_webhook_url?: string;
}

export const BUYER_COPY_BANNED_PATTERNS: Array<{ code: string; pattern: RegExp }> = [
  {
    code: "source_attribution_in_copy",
    pattern:
      /\b(according to supplier specifications|supplier specifications|supplier metadata|source evidence says|source evidence|listed as|(?:details?|specs?|specifications?|dimensions?|measurements?|information|info|data|weight|materials?|color|size)\s+(?:are\s+|is\s+)?not provided|not provided by (?:the\s+)?(?:supplier|source|seller|manufacturer)|intentionally omitted)\b/i,
  },
  {
    code: "non_selling_supplier_field_in_copy",
    pattern:
      /\b(not customized|is customized:\s*no|customization:\s*no|folded:\s*no|with rollers:\s*no|no high-concerned chemical|high-concerned chemical:\s*none|hign-concerned chemical:\s*none)\b/i,
  },
];

export const SHOP_BANNED_PHRASE_CODE = "shop_banned_phrase_in_copy";
export const MISSING_CATEGORY_CODE = "missing_category";

/** Every issue code that means the description contains a banned phrase. */
export const BANNED_PHRASE_CODES: readonly string[] = [
  ...BUYER_COPY_BANNED_PATTERNS.map((rule) => rule.code),
  SHOP_BANNED_PHRASE_CODE,
];

/**
 * Etsy's listing character rules (Open API v3 `createDraftListing`, Etsy help
 * center checked 2026-12-14). Tags: letters, numbers, spaces, `-`, `'`, ™ © ®,
 * and a tag may not start with `-` or `'`. Titles: letters, numbers,
 * punctuation, math symbols, spaces, ™ © ®, with `%`, `:`, `&`, `+` at most once.
 */
export const ETSY_TAG_INVALID_CHARS = /[^\p{L}\p{Nd}\p{Zs}\-'™©®]/gu;
export const ETSY_TITLE_INVALID_CHARS = /[^\p{L}\p{Nd}\p{P}\p{Sm}\p{Zs}™©®]/gu;
export const ETSY_TITLE_SINGLE_USE_SYMBOLS = ["%", ":", "&", "+"] as const;

/** Returns the distinct disallowed characters, quoted and comma-joined, or "" when there are none. */
function findInvalidChars(value: string, pattern: RegExp): string {
  const found = new Set(value.match(pattern) ?? []);
  return [...found].map((c) => `"${c}"`).join(", ");
}

/** True when a tag uses only Etsy-allowed characters and does not start with ' or -. */
export function hasValidEtsyTagCharacters(tag: string): boolean {
  return !findInvalidChars(tag, ETSY_TAG_INVALID_CHARS) && !/^['-]/.test(tag);
}

export interface ValidationOptions {
  bannedLanguage?: string | string[] | null;
}

export function validateCopywritingDraft(
  value: unknown,
  options?: ValidationOptions,
): ListingValidationIssueV1[] {
  const issues: ListingValidationIssueV1[] = [];
  const draft = value as Partial<CopywritingResultDraftV1> | null;
  const listing = draft?.listing;

  if (!listing || typeof listing !== "object") {
    return [
      {
        code: "missing_listing",
        field: "listing",
        severity: "blocking",
        message: "The result must include a listing object.",
      },
    ];
  }

  const title = String(listing.title ?? "").trim();
  const description = String(listing.description ?? "").trim();
  const category = String(listing.category ?? "").trim();
  const tags = Array.isArray(listing.tags)
    ? listing.tags.map((tag) => String(tag).trim()).filter(Boolean)
    : [];

  if (!title) {
    issues.push({
      code: "missing_title",
      field: "title",
      severity: "blocking",
      message: "A listing title is required.",
    });
  } else if (title.length > 140) {
    issues.push({
      code: "title_too_long",
      field: "title",
      severity: "blocking",
      message: "The listing title exceeds 140 characters.",
    });
  }

  if (title) {
    const badTitleChars = findInvalidChars(title, ETSY_TITLE_INVALID_CHARS);
    if (badTitleChars) {
      issues.push({
        code: "invalid_title_characters",
        field: "title",
        severity: "blocking",
        message: `The title contains characters Etsy does not allow: ${badTitleChars}.`,
      });
    }
    for (const symbol of ETSY_TITLE_SINGLE_USE_SYMBOLS) {
      if (title.split(symbol).length - 1 > 1) {
        issues.push({
          code: "title_symbol_repeated",
          field: "title",
          severity: "blocking",
          message: `Etsy allows "${symbol}" only once in a title.`,
        });
      }
    }
  }

  const titleWords = title.match(/[A-Za-z0-9]+/g)?.length ?? 0;
  if (titleWords > 15) {
    issues.push({
      code: "title_wordy",
      field: "title",
      severity: "warning",
      message: "The title is longer than the preferred 15-word guidance.",
    });
  }

  if (!description) {
    issues.push({
      code: "missing_description",
      field: "description",
      severity: "blocking",
      message: "A listing description is required.",
    });
  } else {
    for (const rule of BUYER_COPY_BANNED_PATTERNS) {
      if (rule.pattern.test(description)) {
        issues.push({
          code: rule.code,
          field: "description",
          severity: "blocking",
          message:
            "Buyer-facing descriptions must be customer-ready and cannot include source-attribution phrases or non-selling supplier fields.",
        });
      }
    }

    if (options?.bannedLanguage) {
      const phrases = Array.isArray(options.bannedLanguage)
        ? options.bannedLanguage
        : options.bannedLanguage
            .split(/[,\n]/)
            .map((p) => p.trim())
            .filter(Boolean);

      for (const phrase of phrases) {
        if (!phrase) continue;
        const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const phraseRegex = new RegExp(`\\b${escaped}\\b`, "i");
        if (phraseRegex.test(description)) {
          issues.push({
            code: SHOP_BANNED_PHRASE_CODE,
            field: "description",
            severity: "blocking",
            message: `Description contains banned phrase configured for shop: "${phrase}".`,
          });
        }
      }
    }
  }

  if (!category) {
    issues.push({
      code: MISSING_CATEGORY_CODE,
      field: "category",
      severity: "blocking",
      message: "A defensible listing category is required.",
    });
  }

  if (tags.length === 0) {
    issues.push({
      code: "missing_tags",
      field: "tags",
      severity: "blocking",
      message: "At least one useful tag is required.",
    });
  }
  if (tags.length > 13) {
    issues.push({
      code: "too_many_tags",
      field: "tags",
      severity: "blocking",
      message: "A listing can contain no more than 13 tags.",
    });
  }

  const seen = new Set<string>();
  for (const tag of tags) {
    const normalized = tag.toLocaleLowerCase();
    if (tag.length > 20) {
      issues.push({
        code: "tag_too_long",
        field: "tags",
        severity: "blocking",
        message: `Tag "${tag}" exceeds 20 characters.`,
      });
    }
    const badTagChars = findInvalidChars(tag, ETSY_TAG_INVALID_CHARS);
    if (badTagChars) {
      issues.push({
        code: "invalid_tag_characters",
        field: "tags",
        severity: "blocking",
        message: `Tag "${tag}" contains characters Etsy does not allow: ${badTagChars}.`,
      });
    }
    if (/^['-]/.test(tag)) {
      // Etsy allows ' and - inside a tag but not as its first character.
      issues.push({
        code: "tag_invalid_start",
        field: "tags",
        severity: "blocking",
        message: `Tag "${tag}" cannot start with ' or -.`,
      });
    }
    if (seen.has(normalized)) {
      issues.push({
        code: "duplicate_tag",
        field: "tags",
        severity: "blocking",
        message: `Tag "${tag}" is duplicated.`,
      });
    }
    seen.add(normalized);
  }

  if (listing.price !== null) {
    issues.push({
      code: "price_must_be_manual",
      field: "listing",
      severity: "blocking",
      message: "Final price must remain null for manual entry.",
    });
  }

  return issues;
}

export const ScenePromptAnalysisSchema = z.object({
  productType: z.string().min(1),
  scaleAndSetting: z.string().min(1),
  rationale: z.string().min(1),
});

export type ScenePromptAnalysis = z.infer<typeof ScenePromptAnalysisSchema>;

export const ScenePromptItemSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  prompt: z.string().min(1),
  tileNumber: z.number().int().min(1),
});

export const ScenePromptOutputSchema = z.object({
  analysis: ScenePromptAnalysisSchema.optional(),
  flowPrompt: z.string().min(1),
  flowTileNumber: z.number().int().min(1),
  prompts: z.array(ScenePromptItemSchema).min(1).max(10),
});

export type ScenePromptOutput = z.infer<typeof ScenePromptOutputSchema>;

export interface ScenePromptPackItem {
  id: string;
  label: string;
  prompt: string;
  tileNumber: number;
  referenceImageId: string | null;
}

export interface ScenePromptPackPayload {
  id: string;
  workspace_id: string;
  product_id: string;
  job_id: string | null;
  analysis?: ScenePromptAnalysis | null;
  flow_prompt: string;
  flow_reference_image_id: string | null;
  prompts: ScenePromptPackItem[];
  created_at: string;
  updated_at: string;
}


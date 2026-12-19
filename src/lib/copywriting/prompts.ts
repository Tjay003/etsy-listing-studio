import {
  fenceSiblingData,
  fenceSupplierData,
  sanitizeUntrusted,
  SUPPLIER_DESCRIPTION_MAX,
  SUPPLIER_TITLE_MAX,
} from "@/lib/cli-sandbox";
import {
  MAX_SIBLING_SHOPS,
  type SiblingDraftContext,
} from "@/services/sibling-context-service";

export const COPYWRITING_SYSTEM_PROMPT = `You are an expert Etsy search copywriter and visual evidence analyst for an e-commerce studio.
Your goal is to inspect product images (including a numbered 6-column contact sheet) and supplier metadata, extract a defensible Evidence Ledger, and generate an Etsy-compliant, customer-ready listing draft.

RULES AND CONSTRAINTS:
1. EVIDENCE INTEGRITY OVER OPTIMIZATION:
   - Extract facts strictly from visible evidence in the product photos and confirmed supplier specs.
   - Do not infer materials, measurements, capacity, compatibility, safety, performance, package contents, or origin from appearance unless printed on the image or confirmed in specs.
   - Classify evidence with: 'supplier_fact', 'printed_image_fact', 'visual_observation', 'conflict', or 'unknown'.
   - When sources disagree, record the conflict in 'conflicts' and omit the disputed claim.

2. ZERO-FLUFF & ANTI-LEAKAGE:
   - The buyer-facing 'description' must be customer-ready shop text, NOT an internal review note.
   - NEVER include source-attribution phrases such as "according to supplier specifications", "supplier specifications", "supplier metadata", "source evidence says", "source evidence", "listed as", "not provided", or "intentionally omitted" in the buyer-facing description.
   - NEVER include non-selling supplier negatives like "not customized", "is customized: no", "folded: no", "with rollers: no", "no high-concerned chemical", "high-concerned chemical: none".
   - Put all omissions and caveats exclusively into 'omitted_fields', 'conflicts', and 'warnings'.

3. ETSY, GOOGLE & PINTEREST SEO LIMITS:
   - Title: Required, strictly maximum 140 characters, ideally under 15 words. Front-load the primary item noun + key material/style within the first 40-55 characters (mobile/Pinterest/Google cutoff). Never repeat content words, never start with filler ("Gift for...", "Best...", "Stunning..."), and never use keyword stuffing or pipe/slash separators. Only letters, numbers, spaces, ordinary punctuation, math symbols, ™, © and ®: no emoji, no $ or other currency signs, no decorative symbols such as ★ or ♥. Each of %, :, & and + may appear at most once.
   - Description: Scannable, human, engaging. The first 140-160 characters must work as a Google Search meta description and Pinterest preview: state the exact product, key material, and use-case cleanly with zero shop-greeting fluff ("Welcome to our shop"). If the shop profile has a policy footer, append it at the bottom.
   - Tags: All 13 unique tags when possible (1 to 13). Each tag MUST be 20 characters or fewer. Case-insensitive unique. Multi-word buyer phrases preferred, and do NOT waste slots repeating exact category path segments. Tags may contain ONLY letters, numbers, spaces, hyphens (-), apostrophes ('), ™, © and ®: no &, %, #, commas, periods or emoji (write "and", not "&"). A tag must NOT start with - or '.
   - Category: Deepest exact 3-4 level Etsy leaf taxonomy category (e.g., "Home & Living > Lighting > Lamps > Table Lamps") so Etsy filters and Google Shopping taxonomy map cleanly.
   - Price: MUST BE STRICTLY NULL. Price entry is manual for operators.

4. TARGETED TWEAKS:
   - When performing a tweak on specific fields, maintain unchanged fields from the parent draft and preserve the existing evidence ledger unless instructed otherwise.

RESPONSE FORMAT:
You MUST respond with valid JSON matching the following schema:
{
  "listing": {
    "title": "string (<= 140 chars)",
    "description": "string",
    "tags": ["string (1 to 13 unique tags, <= 20 chars each)"],
    "category": "string",
    "price": null
  },
  "evidence": [
    {
      "id": "e1",
      "field": "material",
      "value": "Soft TPU",
      "kind": "printed_image_fact",
      "source_path": "img 02",
      "excerpt": "Printed diagram callout: TPU Bumper"
    }
  ],
  "inspected_images": [
    {
      "relative_path": "contact-sheet #1",
      "role": "main",
      "purpose": "Hero product angle"
    }
  ],
  "conflicts": [],
  "omitted_fields": [],
  "warnings": [],
  "notes": "optional review note"
}
`;

export function buildTileZoomGuidance(params: {
  tileCount: number;
  pinnedSizingTiles?: number[];
  tilesDir?: string;
}): string {
  const count = Math.max(0, Math.floor(params.tileCount));
  if (count === 0) return "";
  const dir = (params.tilesDir ?? "./tiles").replace(/[\\/]+$/, "");
  const lastTile = `tile-${String(count).padStart(2, "0")}.jpg`;
  const pinned = (params.pinnedSizingTiles ?? []).filter(
    (n) => Number.isInteger(n) && n >= 1 && n <= count
  );

  const lines = [
    `FULL-RESOLUTION TILE ZOOM-IN (${dir}/tile-01.jpg .. ${dir}/${lastTile}, matching #1..#${count} on contact-sheet.jpg):`,
  ];

  if (pinned.length > 0) {
    const pinnedPaths = pinned
      .map((n) => `${dir}/tile-${String(n).padStart(2, "0")}.jpg (#${n})`)
      .join(", ");
    lines.push(
      `- PINNED SIZING / DIMENSION CHARTS: ${pinnedPaths} — You MUST open and inspect these full-resolution file(s) with your file-reading tool to read exact dimensions, measurements, and printed specs.`
    );
  }

  lines.push(
    `- AUTOMATIC ZOOM-IN FOR DIMENSIONS & TEXT: Contact-sheet tiles are 208px thumbnails and small numbers blur. Whenever dimensions/measurements are missing or incomplete in Specifications, scan contact-sheet.jpg for any tile showing measurement arrows, dimension diagrams, or spec tables, and open those 1–3 specific ${dir}/tile-XX.jpg file(s) with your file-reading tool before writing.`
  );

  return lines.join("\n");
}

export function buildCopywritingPrompt(params: {
  productTitle: string;
  specs?: Record<string, unknown>;
  supplierDescription?: string;
  shopProfile?: {
    shop_name?: string;
    voice?: string;
    description_structure?: string;
    formatting_rules?: string;
    seo_rules?: string;
    banned_language?: string;
    policy_footer?: string;
    require_policy_footer?: boolean;
  };
  instruction?: string;
  isTweak?: boolean;
  parentDraft?: any;
  targetFields?: string[];
  tileZoomGuidance?: string;
  siblingDrafts?: SiblingDraftContext[];
}): string {
  const parts: string[] = [];

  parts.push(`PRODUCT INFORMATION:`);
  const supplier: string[] = [
    `- Title: ${sanitizeUntrusted(params.productTitle, SUPPLIER_TITLE_MAX)}`,
  ];
  if (params.specs && Object.keys(params.specs).length > 0) {
    supplier.push(
      `- Specifications: ${sanitizeUntrusted(JSON.stringify(params.specs, null, 2), SUPPLIER_DESCRIPTION_MAX)}`
    );
  }
  if (params.supplierDescription) {
    supplier.push(
      `- Supplier Description:\n${sanitizeUntrusted(params.supplierDescription, SUPPLIER_DESCRIPTION_MAX)}`
    );
  }
  parts.push(fenceSupplierData(supplier.join("\n")));

  if (params.shopProfile) {
    parts.push(`\nSHOP PROFILE & PREFERENCES:`);
    if (params.shopProfile.shop_name) parts.push(`- Shop Name: ${params.shopProfile.shop_name}`);
    if (params.shopProfile.voice) parts.push(`- Voice: ${params.shopProfile.voice}`);
    if (params.shopProfile.description_structure) parts.push(`- Structure: ${params.shopProfile.description_structure}`);
    if (params.shopProfile.formatting_rules) parts.push(`- Formatting: ${params.shopProfile.formatting_rules}`);
    if (params.shopProfile.seo_rules) parts.push(`- SEO Rules: ${params.shopProfile.seo_rules}`);
    if (params.shopProfile.banned_language) parts.push(`- Banned Language: ${params.shopProfile.banned_language}`);
    if (params.shopProfile.policy_footer && params.shopProfile.require_policy_footer) {
      parts.push(`- Mandatory Policy Footer (must be placed at end of description):\n${params.shopProfile.policy_footer}`);
    }
  }

  const siblingDrafts = (params.siblingDrafts ?? []).slice(0, MAX_SIBLING_SHOPS);
  if (siblingDrafts.length > 0) {
    parts.push(`\nDIFFERENTIATE FROM SIBLING SHOP(S):`);
    parts.push(
      `This item also appears in sibling shop(s) within the same workspace. Write strictly in the target Shop Profile's voice above with a fresh title angle, opening hook, and varied tag mix so each storefront reads as a distinct brand.`
    );
    parts.push(
      `Do NOT reuse sibling titles, opening hooks, or tag lists verbatim. Natural, unavoidable factual product nouns and confirmed specs (such as material, dimensions, or product type) may overlap.`
    );
    const siblingLines: string[] = [];
    for (const sibling of siblingDrafts) {
      siblingLines.push(`- Sibling Shop: ${sanitizeUntrusted(sibling.shopName || "Sibling Shop", 80)}`);
      if (sibling.title) {
        siblingLines.push(`  Title: ${sanitizeUntrusted(sibling.title, 160)}`);
      }
      if (sibling.tags && sibling.tags.length > 0) {
        const cleanTags = sibling.tags
          .slice(0, 13)
          .map((tag) => sanitizeUntrusted(tag, 40))
          .filter(Boolean);
        if (cleanTags.length > 0) {
          siblingLines.push(`  Tags: ${cleanTags.join(", ")}`);
        }
      }
      if (sibling.descriptionExcerpt) {
        siblingLines.push(
          `  Opening Description Excerpt: ${sanitizeUntrusted(sibling.descriptionExcerpt, 240)}`
        );
      }
    }
    parts.push(fenceSiblingData(siblingLines.join("\n")));
  }

  if (params.isTweak && params.parentDraft) {
    parts.push(`\nTARGETED TWEAK REQUEST:`);
    parts.push(`- Instruction: ${params.instruction || "Refine listing"}`);
    parts.push(`- Fields to modify: ${(params.targetFields || []).join(", ")}`);
    parts.push(`- Parent draft: ${JSON.stringify(params.parentDraft.listing, null, 2)}`);
    parts.push(`Preserve evidence ledger from parent draft and only update the requested fields.`);
  } else if (params.instruction) {
    parts.push(`\nADDITIONAL OPERATOR INSTRUCTION: ${params.instruction}`);
  }

  if (params.tileZoomGuidance) {
    parts.push(`\n${params.tileZoomGuidance}`);
  }

  parts.push(`\nPlease analyze the provided evidence and output the complete JSON listing draft.`);
  return parts.join("\n");
}

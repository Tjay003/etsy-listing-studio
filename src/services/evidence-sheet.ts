import sharp, { type OverlayOptions } from "sharp";
import type { Db } from "./errors";
import { fetchImageBuffer } from "@/lib/image-fetch";
import type { ImageRole } from "@/lib/domain/contracts";

sharp.cache(false);

export interface EvidenceImageInput {
  id: string;
  role: ImageRole;
  sort_index?: number;
  storage_kind?: "remote_cdn" | "r2";
  remote_url?: string | null;
  r2_key?: string | null;
  variation_name?: string | null;
  buffer?: Buffer;
}

export interface PrepareEvidenceSheetOptions {
  images?: EvidenceImageInput[];
  referenceImageId?: string | null;
  sizingImageIds?: string[];
  includeTileBuffers?: boolean;
  productId?: string;
  db?: Db;
  workspaceId?: string;
}

export interface EvidenceManifestImageEntry {
  position: number; // 1-based
  id: string;
  role: ImageRole;
  variation_name?: string | null;
  reference: boolean;
  sizing?: boolean;
  remote_url?: string | null;
  r2_key?: string | null;
}

export interface EvidenceSheetResult {
  contactSheetBuffer: Buffer;
  mimeType: "image/jpeg";
  width: number;
  height: number;
  manifest: {
    schema_version: number;
    product_id?: string;
    reference_image_id?: string | null;
    total_images: number;
    images: EvidenceManifestImageEntry[];
  };
  tileBuffers?: Array<{ position: number; id: string; buffer: Buffer }>;
}

const EVIDENCE_ROLE_PRIORITY: Record<string, number> = {
  description: 0,
  main: 1,
  variation: 2,
};

export function sortImagesForEvidenceSheet<
  T extends { id: string; role?: string | null; sort_index?: number | null }
>(images: T[], referenceImageId?: string | null, sizingImageIds?: string[]): T[] {
  const sizingSet = new Set(sizingImageIds ?? []);
  return [...images]
    .sort((a, b) => {
      const aIsRef = Boolean(referenceImageId) && a.id === referenceImageId;
      const bIsRef = Boolean(referenceImageId) && b.id === referenceImageId;
      if (aIsRef && !bIsRef) return -1;
      if (!aIsRef && bIsRef) return 1;

      const aIsSizing = sizingSet.has(a.id);
      const bIsSizing = sizingSet.has(b.id);
      if (aIsSizing && !bIsSizing) return -1;
      if (!aIsSizing && bIsSizing) return 1;

      const prioDiff =
        (EVIDENCE_ROLE_PRIORITY[a.role ?? ""] ?? 99) -
        (EVIDENCE_ROLE_PRIORITY[b.role ?? ""] ?? 99);
      if (prioDiff !== 0) return prioDiff;

      return (a.sort_index ?? 0) - (b.sort_index ?? 0);
    })
    .slice(0, 48);
}

export async function prepareEvidenceSheet(
  options: PrepareEvidenceSheetOptions
): Promise<EvidenceSheetResult> {
  let images: EvidenceImageInput[] = [];
  let refId = options.referenceImageId ?? null;
  let sizingIds: string[] = Array.isArray(options.sizingImageIds) ? options.sizingImageIds : [];

  if (options.images && options.images.length > 0) {
    images = [...options.images];
  } else if (options.db && options.productId && options.workspaceId) {
    // Query product_images and product reference_image_id from database
    const { data: prodData } = await options.db
      .from("source_products")
      .select("id, reference_image_id, sizing_image_ids")
      .eq("workspace_id", options.workspaceId)
      .eq("id", options.productId)
      .maybeSingle();

    if (prodData && !refId) {
      refId = prodData.reference_image_id;
    }
    if (
      prodData &&
      sizingIds.length === 0 &&
      Array.isArray((prodData as { sizing_image_ids?: unknown }).sizing_image_ids)
    ) {
      sizingIds = (prodData as { sizing_image_ids: string[] }).sizing_image_ids;
    }

    const { data: imgRows, error } = await options.db
      .from("product_images")
      .select("*")
      .eq("workspace_id", options.workspaceId)
      .eq("product_id", options.productId)
      .order("sort_index", { ascending: true });

    if (error) {
      throw new Error(`Failed to load product images: ${error.message}`);
    }

    images = (imgRows || []).map((row: any) => ({
      id: row.id,
      role: row.role as ImageRole,
      sort_index: row.sort_index,
      storage_kind: row.storage_kind,
      remote_url: row.remote_url,
      r2_key: row.r2_key,
      variation_name: row.variation_name,
    }));
  }

  const sizingSet = new Set(sizingIds);
  const sortedImages = sortImagesForEvidenceSheet(images, refId, sizingIds);

  const tileSize = 220;
  const columns = 6;
  const count = sortedImages.length;
  const rows = Math.max(1, Math.ceil(count / columns));
  const composites: OverlayOptions[] = [];
  const manifestEntries: EvidenceManifestImageEntry[] = [];
  const tileBuffers: Array<{ position: number; id: string; buffer: Buffer }> = [];

  for (let position = 0; position < count; position += 1) {
    const item = sortedImages[position];
    let imgBuffer: Buffer;

    if (item.buffer) {
      imgBuffer = item.buffer;
    } else {
      try {
        const fetched = await fetchImageBuffer({
          storageKind: item.storage_kind || "remote_cdn",
          remoteUrl: item.remote_url,
          r2Key: item.r2_key,
          workspaceId: options.workspaceId,
        });
        imgBuffer = fetched.buffer;
      } catch (err) {
        // If fetch fails, generate a fallback placeholder tile
        imgBuffer = await sharp({
          create: {
            width: tileSize - 12,
            height: tileSize - 12,
            channels: 3,
            background: "#d6cfc7",
          },
        })
          .png()
          .toBuffer();
      }
    }

    const tileLeft = (position % columns) * tileSize + 6;
    const tileTop = Math.floor(position / columns) * tileSize + 6;

    // Auto-orient, fit inside 208x208 on #f7f4ed background
    const tileBuffer = await sharp(imgBuffer)
      .rotate()
      .resize(tileSize - 12, tileSize - 12, {
        fit: "contain",
        background: "#f7f4ed",
      })
      .flatten({ background: "#f7f4ed" })
      .jpeg({ quality: 78 })
      .toBuffer();

    composites.push({
      input: tileBuffer,
      left: tileLeft,
      top: tileTop,
    });

    // Composite 1-based index badge on the top-left of each tile
    const posNum = position + 1;
    const isRef = item.id === refId;
    const isSizing = sizingSet.has(item.id);
    const badgeText = isRef ? `#${posNum} REF` : isSizing ? `#${posNum} SIZE` : `#${posNum}`;
    const badgeWidth = isRef ? 54 : isSizing ? 58 : 32;
    const badgeColor = isRef ? "#F1641E" : isSizing ? "#0F766E" : "#18181B";
    const badgeSvg = Buffer.from(
      `<svg width="${badgeWidth}" height="20" xmlns="http://www.w3.org/2000/svg">` +
        `<rect width="${badgeWidth}" height="20" rx="4" fill="${badgeColor}" />` +
        `<text x="${badgeWidth / 2}" y="14" font-family="monospace, sans-serif" font-size="11" font-weight="bold" fill="#FFFFFF" text-anchor="middle">${badgeText}</text>` +
        `</svg>`
    );

    composites.push({
      input: badgeSvg,
      left: tileLeft + 4,
      top: tileTop + 4,
    });

    if (options.includeTileBuffers) {
      const hiRes = await sharp(imgBuffer)
        .rotate()
        .resize(1400, 1400, {
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#f7f4ed" })
        .jpeg({ quality: 86 })
        .toBuffer();
      tileBuffers.push({ position: posNum, id: item.id, buffer: hiRes });
    }

    manifestEntries.push({
      position: posNum,
      id: item.id,
      role: item.role,
      variation_name: item.variation_name ?? null,
      reference: isRef,
      sizing: isSizing,
      remote_url: item.remote_url ?? null,
      r2_key: item.r2_key ?? null,
    });
  }

  const canvasWidth = columns * tileSize;
  const canvasHeight = rows * tileSize;

  const contactSheetBuffer = await sharp({
    create: {
      width: canvasWidth,
      height: canvasHeight,
      channels: 3,
      background: "#e8e1d6",
    },
  })
    .composite(composites)
    .jpeg({ quality: 82 })
    .toBuffer();

  return {
    contactSheetBuffer,
    mimeType: "image/jpeg",
    width: canvasWidth,
    height: canvasHeight,
    manifest: {
      schema_version: 1,
      product_id: options.productId,
      reference_image_id: refId,
      total_images: count,
      images: manifestEntries,
    },
    ...(options.includeTileBuffers ? { tileBuffers } : {}),
  };
}

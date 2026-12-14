/**
 * Browser side of the Listing Export: fetch the JSON rows, build the ZIP with
 * same-origin photo fetches, and hand the file to the browser. UI code loads
 * this with `import()` so JSZip and the XLSX writer stay out of First Load JS.
 */
import {
  buildListingExportZip,
  type ListingExportMode,
  type ListingExportProgress,
  type ListingExportResult,
  type ListingExportRow,
} from "./listing-export";
import { writeListingXlsx } from "./xlsx-writer";

export interface RunListingExportOptions {
  workspaceId: string;
  productIds: string[];
  mode: ListingExportMode;
  shopName?: string;
  onProgress?: (progress: ListingExportProgress) => void;
}

async function fetchStorageBytes(storagePath: string): Promise<Uint8Array> {
  const res = await fetch(storagePath, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function downloadBytes(bytes: Uint8Array, fileName: string) {
  const blob = new Blob([bytes as BlobPart], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke after the click has handed the Blob to the download.
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function runListingExport(options: RunListingExportOptions): Promise<ListingExportResult> {
  const res = await fetch(`/api/workspaces/${options.workspaceId}/export/listing-data`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ productIds: options.productIds }),
  });
  const data = (await res.json().catch(() => null)) as { rows?: ListingExportRow[]; error?: string } | null;
  if (!res.ok) throw new Error(data?.error || `Export failed (${res.status})`);
  const rows = data?.rows ?? [];
  if (rows.length === 0) throw new Error("No listings found to export.");

  const result = await buildListingExportZip(rows, {
    mode: options.mode,
    fetchBytes: fetchStorageBytes,
    writeXlsx: writeListingXlsx,
    onProgress: options.onProgress,
    shopName: options.shopName,
  });
  downloadBytes(result.bytes, result.fileName);
  return result;
}

export type SupportedImageFormat = 'jpeg' | 'png' | 'webp';
export type OutputFormatChoice = 'keep' | SupportedImageFormat;

export interface SanitizeImageOptions {
  format?: OutputFormatChoice;
  quality?: number; // default 95 for JPEG/WebP
  width?: number;
  height?: number;
}

export type MarkerStatus = 'danger' | 'warning' | 'none';

export interface ScrubAuditMarker {
  name: string;
  detail: string;
  before: string;
  beforeBytes?: number;
  status: MarkerStatus;
  after: string;
}

export interface DetailedImageInspection {
  format: 'jpeg' | 'png' | 'webp' | 'unknown';
  width: number;
  height: number;
  hasC2PA: boolean;
  hasAIProvenance: boolean;
  hasExif: boolean;
  hasXmp: boolean;
  hasIptc: boolean;
  hasIcc: boolean;
  hasPngText: boolean;
  totalMetadataBytes: number;
  detected_chunks: string[];
  markers: ScrubAuditMarker[];
}

export interface ScrubAudit {
  clean_verified: boolean;
  before_size_bytes: number;
  after_size_bytes: number;
  before_metadata_bytes: number;
  after_metadata_bytes: number;
  input_format: 'jpeg' | 'png' | 'webp' | 'unknown';
  output_format: SupportedImageFormat;
  width: number;
  height: number;
  detected_chunks: string[];
  markers: ScrubAuditMarker[];
  method: string;
}

export interface SanitizedImageResult {
  sanitized_buffer: Buffer;
  audit: ScrubAudit;
}

/** Response header carrying the compact JSON ScrubAudit for a cleaned image. */
export const SCRUB_AUDIT_HEADER = 'X-Scrub-Audit';
const SCRUB_AUDIT_HEADER_MAX = 4096;

/**
 * Serialises an audit for the X-Scrub-Audit header: compact JSON, non-ASCII
 * escaped (header values must be ASCII), and the chunk list trimmed so the
 * whole value stays within 4 KB.
 */
export function encodeScrubAuditHeader(audit: ScrubAudit): string {
  const toAscii = (value: unknown) =>
    JSON.stringify(value).replace(
      /[^\x20-\x7e]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );

  const chunks = [...audit.detected_chunks];
  let encoded = toAscii({ ...audit, detected_chunks: chunks });
  while (encoded.length > SCRUB_AUDIT_HEADER_MAX && chunks.length > 0) {
    chunks.pop();
    encoded = toAscii({ ...audit, detected_chunks: chunks });
  }
  if (encoded.length > SCRUB_AUDIT_HEADER_MAX) {
    encoded = toAscii({ ...audit, detected_chunks: [], markers: [], method: '' });
  }
  return encoded;
}

export function decodeScrubAuditHeader(value: string): ScrubAudit {
  return JSON.parse(value) as ScrubAudit;
}

export function mimeTypeForFormat(fmt: SupportedImageFormat): string {
  if (fmt === 'png') return 'image/png';
  if (fmt === 'webp') return 'image/webp';
  return 'image/jpeg';
}

/** `photo.HEIC` + jpeg → `clean_photo.jpg`. */
export function cleanFileName(originalName: string, fmt: SupportedImageFormat): string {
  const ext = fmt === 'jpeg' ? 'jpg' : fmt;
  return `clean_${originalName.replace(/\.[^/.]+$/, '')}.${ext}`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 bytes';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

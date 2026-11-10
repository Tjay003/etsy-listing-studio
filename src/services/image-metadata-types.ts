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

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 bytes';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

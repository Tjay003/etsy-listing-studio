import { NextResponse } from 'next/server';
import {
  sanitizeImageBuffer,
  OutputFormatChoice,
  SCRUB_AUDIT_HEADER,
  encodeScrubAuditHeader,
  mimeTypeForFormat,
} from '@/services/image-metadata-scrubber';
import { toHttpError } from '@/lib/http-errors';
import { getApiAuthContext } from '@/lib/api-auth';
import { createRateLimiter } from '@/lib/rate-limit';
import { ValidationError } from '@/services/errors';
import { MAX_UPLOAD_BYTES, OVERSIZE_UPLOAD_MESSAGE } from '@/lib/single-file-upload';

const OUTPUT_FORMATS: OutputFormatChoice[] = ['keep', 'jpeg', 'png', 'webp'];
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/heic',
]);

// 60 files per minute per Workspace. In-memory: each function instance keeps
// its own window and a cold start resets it.
const limiter = createRateLimiter({ limit: 60, windowMs: 60_000 });

/**
 * Cleans one image per request (Vercel caps bodies at 4.5 MB) for signed-in
 * Operators. The response body is the cleaned image; the audit travels in the
 * X-Scrub-Audit header.
 */
export async function POST(request: Request) {
  try {
    const auth = await getApiAuthContext(request);

    // One file per request, so counting requests counts files.
    if (!limiter.take(auth.workspaceId)) {
      return NextResponse.json(
        { error: 'Too many images. The Cleaner allows 60 files per minute.' },
        { status: 429, headers: { 'Retry-After': '60' } },
      );
    }

    const formData = await request.formData();
    const files = [
      ...formData.getAll('file'),
      ...formData.getAll('files'),
    ].filter((item): item is File => item instanceof File && item.size > 0);

    if (files.length === 0) {
      return NextResponse.json(
        { error: 'No file provided for scrubbing' },
        { status: 400 },
      );
    }
    if (files.length > 1) {
      return NextResponse.json(
        { error: 'Send one file per request' },
        { status: 400 },
      );
    }

    const [file] = files;
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ValidationError(OVERSIZE_UPLOAD_MESSAGE);
    }
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      throw new ValidationError('Unsupported file type. Use JPEG, PNG, WebP, AVIF, GIF or HEIC.');
    }

    const outputFormatRaw = formData.get('output_format')?.toString() || 'keep';
    const outputFormat = OUTPUT_FORMATS.includes(outputFormatRaw as OutputFormatChoice)
      ? (outputFormatRaw as OutputFormatChoice)
      : 'keep';

    const buffer = Buffer.from(await file.arrayBuffer());
    const { sanitized_buffer, audit } = await sanitizeImageBuffer(buffer, {
      format: outputFormat,
      quality: 95,
    });

    return new Response(new Uint8Array(sanitized_buffer), {
      status: 200,
      headers: {
        'Content-Type': mimeTypeForFormat(audit.output_format),
        'Content-Length': sanitized_buffer.length.toString(),
        'Cache-Control': 'no-store',
        [SCRUB_AUDIT_HEADER]: encodeScrubAuditHeader(audit),
      },
    });
  } catch (error: unknown) {
    return toHttpError(error);
  }
}

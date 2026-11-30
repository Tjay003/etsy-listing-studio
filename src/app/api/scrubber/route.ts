import { NextResponse } from 'next/server';
import {
  sanitizeImageBuffer,
  OutputFormatChoice,
  SCRUB_AUDIT_HEADER,
  encodeScrubAuditHeader,
  mimeTypeForFormat,
} from '@/services/image-metadata-scrubber';
import { toHttpError } from '@/lib/http-errors';

const OUTPUT_FORMATS: OutputFormatChoice[] = ['keep', 'jpeg', 'png', 'webp'];

/**
 * Cleans one image per request (Vercel caps bodies at 4.5 MB). The response
 * body is the cleaned image; the audit travels in the X-Scrub-Audit header.
 */
export async function POST(request: Request) {
  try {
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

    const outputFormatRaw = formData.get('output_format')?.toString() || 'keep';
    const outputFormat = OUTPUT_FORMATS.includes(outputFormatRaw as OutputFormatChoice)
      ? (outputFormatRaw as OutputFormatChoice)
      : 'keep';

    const buffer = Buffer.from(await files[0].arrayBuffer());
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

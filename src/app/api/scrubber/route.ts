import { NextRequest, NextResponse } from 'next/server';
import {
  sanitizeImageBuffer,
  OutputFormatChoice,
  SupportedImageFormat,
  ScrubAudit,
} from '@/services/image-metadata-scrubber';
import JSZip from 'jszip';

export interface ScrubbedFileResponse {
  original_name: string;
  clean_name: string;
  mime_type: string;
  data_base64: string;
  data_url: string;
  audit: ScrubAudit;
}

export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const downloadZip = url.searchParams.get('download') === 'zip';

    const formData = await request.formData();
    const rawFiles = [
      ...formData.getAll('files'),
      ...formData.getAll('file'),
    ].filter((item): item is File => item instanceof File && item.size > 0);

    if (rawFiles.length === 0) {
      return NextResponse.json(
        { error: 'No files provided for scrubbing' },
        { status: 400 },
      );
    }

    const outputFormatRaw = formData.get('output_format')?.toString() || 'keep';
    let outputFormat: OutputFormatChoice = 'keep';
    if (['keep', 'jpeg', 'png', 'webp'].includes(outputFormatRaw)) {
      outputFormat = outputFormatRaw as OutputFormatChoice;
    }

    const scrubbedFiles: ScrubbedFileResponse[] = [];
    let totalMetadataRemoved = 0;

    for (const file of rawFiles) {
      const buffer = Buffer.from(await file.arrayBuffer());
      const { sanitized_buffer, audit } = await sanitizeImageBuffer(buffer, {
        format: outputFormat,
        quality: 95,
      });

      totalMetadataRemoved += audit.before_metadata_bytes;

      const ext = getExtensionForFormat(audit.output_format);
      const originalBase = file.name.replace(/\.[^/.]+$/, '');
      const cleanName = `clean_${originalBase}.${ext}`;
      const mimeType = getMimeTypeForFormat(audit.output_format);
      const base64 = sanitized_buffer.toString('base64');

      scrubbedFiles.push({
        original_name: file.name,
        clean_name: cleanName,
        mime_type: mimeType,
        data_base64: base64,
        data_url: `data:${mimeType};base64,${base64}`,
        audit,
      });
    }

    // Direct ZIP export
    if (downloadZip) {
      const zip = new JSZip();
      for (const item of scrubbedFiles) {
        const fileBuffer = Buffer.from(item.data_base64, 'base64');
        zip.file(item.clean_name, fileBuffer);
      }

      const zipBuffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      return new Response(zipBuffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="sanitized_assets.zip"',
          'Content-Length': zipBuffer.length.toString(),
        },
      });
    }

    return NextResponse.json({
      success: true,
      files_scrubbed_count: scrubbedFiles.length,
      total_metadata_removed_bytes: totalMetadataRemoved,
      files: scrubbedFiles,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Failed to scrub image metadata' },
      { status: 500 },
    );
  }
}

function getExtensionForFormat(fmt: SupportedImageFormat): string {
  switch (fmt) {
    case 'png':
      return 'png';
    case 'webp':
      return 'webp';
    case 'jpeg':
    default:
      return 'jpg';
  }
}

function getMimeTypeForFormat(fmt: SupportedImageFormat): string {
  switch (fmt) {
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'jpeg':
    default:
      return 'image/jpeg';
  }
}

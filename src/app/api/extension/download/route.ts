import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function collectExtensionFiles(
  rootDir: string,
  currentDir: string
): Promise<Array<{ relPath: string; fullPath: string }>> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  const results: Array<{ relPath: string; fullPath: string }> = [];

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectExtensionFiles(rootDir, fullPath);
      results.push(...nested);
    } else if (entry.isFile()) {
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      results.push({ relPath, fullPath });
    }
  }

  return results;
}

export async function GET() {
  const extensionDir = path.join(process.cwd(), "extension");

  try {
    const stat = await fs.stat(extensionDir);
    if (!stat.isDirectory()) {
      return NextResponse.json(
        { error: "Extension directory not found." },
        { status: 404 }
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Extension directory not found." },
      { status: 404 }
    );
  }

  let version = "2.0.0";
  try {
    const manifestRaw = await fs.readFile(
      path.join(extensionDir, "manifest.json"),
      "utf8"
    );
    const manifest = JSON.parse(manifestRaw) as { version?: unknown };
    if (typeof manifest.version === "string" && manifest.version.trim()) {
      version = manifest.version.trim().replace(/[^0-9A-Za-z._-]/g, "");
    }
  } catch {
    // Fallback to default version if manifest cannot be parsed
  }

  const files = await collectExtensionFiles(extensionDir, extensionDir);
  if (files.length === 0) {
    return NextResponse.json(
      { error: "Extension directory is empty." },
      { status: 404 }
    );
  }

  const zip = new JSZip();
  await Promise.all(
    files.map(async ({ relPath, fullPath }) => {
      const data = await fs.readFile(fullPath);
      zip.file(relPath, data);
    })
  );

  const bytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const filename = `etsy-listing-studio-extension-v${version}.zip`;

  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "public, max-age=300",
      "X-Extension-Version": version,
    },
  });
}

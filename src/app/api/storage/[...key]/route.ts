import { NextResponse } from "next/server";
import path from "node:path";
import { getVerifiedSessionClient } from "@/lib/api-auth";
import { toHttpError } from "@/lib/http-errors";
import { verifyStorageSignature } from "@/lib/storage-links";
import {
  getStorageService,
  LocalDiskStorageService,
} from "@/services/storage-service";

const EXTENSION_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

/** Types the browser may render inline; everything else is served as a download. */
const INLINE_TYPES = new Set(Object.values(EXTENSION_TYPES).concat("image/heic"));

/**
 * Serves stored objects to members of the owning Workspace only. The R2 bucket
 * is private, so this route is the sole gate. The workspace comes from the key
 * (`workspaces/<workspaceId>/...`), so a member of several workspaces can read
 * each one's files. Keys outside a workspace the caller belongs to return 404
 * (not 403) so key existence is never revealed.
 *
 * A request with both `exp` and `sig` query params is served without a session
 * when the signature is valid (see `@/lib/storage-links`); otherwise 404.
 */
export async function GET(request: Request, props: { params: Promise<{ key: string[] }> }) {
  const params = await props.params;
  const segments = (params.key ?? []).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });

  if (
    segments.length === 0 ||
    segments.some(
      (s) => s === ".." || s === "." || s === "" || /[\\/]/.test(s) || s.includes("\0")
    )
  ) {
    return NextResponse.json({ error: "Invalid storage key" }, { status: 400 });
  }

  const key = segments.join("/");
  const [root, workspaceId] = segments;
  const inWorkspace = root === "workspaces" && !!workspaceId && segments.length >= 3;

  const query = new URL(request.url).searchParams;
  const exp = query.get("exp");
  const sig = query.get("sig");
  const signed = exp !== null && sig !== null;

  if (signed) {
    // A signed link (e.g. for the Operator's Apps Script) stands in for the
    // session. A bad, expired or disabled signature looks like a non-member.
    if (!inWorkspace || !verifyStorageSignature(key, exp, sig)) {
      return notFound();
    }
  } else {
    let client: Awaited<ReturnType<typeof getVerifiedSessionClient>>;
    try {
      client = await getVerifiedSessionClient(request);
    } catch (err) {
      return toHttpError(err);
    }

    if (!inWorkspace) {
      return notFound();
    }
    const { data: isMember, error: memberError } = await client.rpc("is_workspace_member", {
      ws: workspaceId,
    });
    if (memberError || isMember !== true) {
      return notFound();
    }
  }

  const localDisk = new LocalDiskStorageService();

  try {
    let body: Buffer;
    let contentType: string | undefined;
    try {
      body = await localDisk.download(key);
      contentType = await localDisk.getContentType(key);
    } catch {
      const activeStorage = getStorageService();
      if (activeStorage instanceof LocalDiskStorageService) {
        throw new Error(`Object not found in storage: ${key}`);
      }
      body = await activeStorage.download(key);
    }

    const storedType = (
      contentType ??
      EXTENSION_TYPES[path.extname(key).toLowerCase()] ??
      ""
    )
      .split(";")[0]
      .trim()
      .toLowerCase();
    const inline = INLINE_TYPES.has(storedType);
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        // Only known image types render inline; anything else (e.g. HTML or
        // SVG stored before uploads were sniffed) downloads instead of running
        // on this origin.
        "Content-Type": inline ? storedType : "application/octet-stream",
        ...(inline ? {} : { "Content-Disposition": "attachment" }),
        "X-Content-Type-Options": "nosniff",
        "Content-Length": String(body.length),
        // Signed links are short-lived; never let a cache outlive them.
        "Cache-Control": signed ? "private, no-store" : "private, max-age=86400",
        Vary: "Cookie, Authorization",
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.startsWith("Invalid storage key")) {
      return NextResponse.json({ error: "Invalid storage key" }, { status: 400 });
    }
    return notFound();
  }
}

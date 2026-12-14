import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { toHttpError } from "@/lib/http-errors";
import { MAX_UPLOAD_BYTES } from "@/lib/single-file-upload";
import { getStorageService } from "@/services/storage-service";

export const runtime = "nodejs";

function extFromMime(mime: string): string {
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  return "jpg";
}

export async function POST(
  request: Request,
  props: { params: Promise<{ workspaceId: string; shopId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId);

    const { data: shop, error: shopErr } = await authCtx.client
      .from("shop_profiles")
      .select("id")
      .eq("workspace_id", params.workspaceId)
      .eq("id", params.shopId)
      .maybeSingle();

    if (shopErr) throw new Error(shopErr.message);
    if (!shop) {
      return NextResponse.json({ error: "Shop profile not found" }, { status: 404 });
    }

    const formData = await request.formData();
    const file = formData.get("file");
    const rawSlotId = String(formData.get("slotId") ?? "slot").trim();
    const safeSlotId =
      rawSlotId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 32) || "slot";

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Image file is required." },
        { status: 400 }
      );
    }
    if (!file.type.startsWith("image/")) {
      return NextResponse.json(
        { error: "Only image files are supported." },
        { status: 400 }
      );
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "Template image must be under 4.5 MB." },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const ext = extFromMime(file.type);
    const key = `workspaces/${params.workspaceId}/shop-profiles/${params.shopId}/slot-templates/${safeSlotId}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

    await getStorageService().upload({
      key,
      body: buffer,
      contentType: file.type,
    });

    return NextResponse.json({
      ok: true,
      key,
      url: `/api/storage/${key}`,
      fileName: file.name.slice(0, 120),
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

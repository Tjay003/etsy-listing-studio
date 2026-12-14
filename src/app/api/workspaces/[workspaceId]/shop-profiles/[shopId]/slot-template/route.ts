import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getApiAuthContext } from "@/lib/api-auth";
import { toHttpError } from "@/lib/http-errors";
import { readUploadedImage } from "@/lib/uploaded-image";
import { cleanUploadedPhoto } from "@/services/image-metadata-scrubber";
import { getStorageService } from "@/services/storage-service";

export const runtime = "nodejs";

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

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: "Image file is required." },
        { status: 400 }
      );
    }

    // Size cap and type from the file's bytes, never the client's `file.type`.
    const photo = await cleanUploadedPhoto((await readUploadedImage(file)).buffer);
    const key = `workspaces/${params.workspaceId}/shop-profiles/${params.shopId}/slot-templates/${safeSlotId}-${crypto.randomUUID().slice(0, 8)}.${photo.ext}`;

    await getStorageService().upload({
      key,
      body: photo.buffer,
      contentType: photo.contentType,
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

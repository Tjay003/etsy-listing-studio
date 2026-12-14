import sharp from "sharp";
import { getApiAuthContext } from "@/lib/api-auth";
import { getJobById } from "@/services/copywriting-service";
import { ForbiddenError, NotFoundError } from "@/services/errors";
import { fetchImageBuffer } from "@/lib/image-fetch";
import { toHttpError } from "@/lib/http-errors";

export async function GET(
  request: Request,
  props: { params: Promise<{ workspaceId: string; jobId: string; imageId: string }> }
) {
  const params = await props.params;
  try {
    const authCtx = await getApiAuthContext(request, params.workspaceId, {
      allowWorkerToken: true,
    });
    const job = await getJobById(authCtx.client, params.jobId);
    if (job.workspace_id !== params.workspaceId) {
      throw new ForbiddenError("Unauthorized workspace access");
    }

    const { data: imgRow, error } = await authCtx.client
      .from("product_images")
      .select("id, storage_kind, remote_url, r2_key")
      .eq("id", params.imageId)
      .eq("workspace_id", params.workspaceId)
      .eq("product_id", job.product_id)
      .maybeSingle();

    if (error || !imgRow) {
      throw new NotFoundError("Product image");
    }

    const fetched = await fetchImageBuffer({
      storageKind: (imgRow.storage_kind as "remote_cdn" | "r2") || "remote_cdn",
      remoteUrl: imgRow.remote_url as string | null,
      r2Key: imgRow.r2_key as string | null,
      workspaceId: params.workspaceId,
    });

    const resized = await sharp(fetched.buffer)
      .rotate()
      .resize(1400, 1400, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#f7f4ed" })
      .jpeg({ quality: 86 })
      .toBuffer();

    return new Response(new Uint8Array(resized), {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err: unknown) {
    return toHttpError(err);
  }
}

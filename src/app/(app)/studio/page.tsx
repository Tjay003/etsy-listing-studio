import Link from "next/link";
import { ArrowLeft, ChevronLeft, ChevronRight, Sparkles, Wand2 } from "lucide-react";
import { requireAppSession } from "@/lib/app-session";
import { getSourceProduct, listSourceProducts } from "@/services/ingest-service";
import { listSceneVariants } from "@/services/scene-generation-service";
import { SceneStudioPane } from "@/components/studio/scene-studio-pane";

export const dynamic = "force-dynamic";

export default async function StudioPage({
  searchParams,
}: {
  searchParams?: { product?: string };
}) {
  const { db, workspace, activeShop } = await requireAppSession();

  let targetProductId = searchParams?.product;

  // If no product is specified, grab the most recent one for this shop
  if (!targetProductId) {
    const recent = await listSourceProducts(db, {
      workspaceId: workspace.id,
      shopProfileId: activeShop.id,
    });
    if (recent.length > 0) {
      targetProductId = recent[0].id;
    }
  }

  if (!targetProductId) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-20 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl border-2 bg-card shadow-hard-md">
          <Sparkles size={32} className="text-accent" />
        </div>
        <h1 className="text-2xl font-bold text-ink">No Products in Studio</h1>
        <p className="max-w-md text-sm text-muted">
          Your studio is ready for image generation and copywriting. Ingest your first product from the catalog or Chrome extension to begin.
        </p>
        <Link href="/catalog" className="btn-primary">
          Go to Catalog
        </Link>
      </div>
    );
  }

  let product;
  try {
    product = await getSourceProduct(db, workspace.id, targetProductId);
  } catch {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-20 text-center">
        <h1 className="text-2xl font-bold text-ink">Product Not Found</h1>
        <p className="text-sm text-muted">
          The requested product could not be found or you don&apos;t have access to it.
        </p>
        <Link href="/catalog" className="btn-secondary">
          Back to Catalog
        </Link>
      </div>
    );
  }

  const variants = await listSceneVariants(db, workspace.id, product.id);

  return (
    <div className="flex flex-col gap-5">
      {/* Studio Header Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/catalog"
            className="btn-secondary min-h-[38px] px-3 text-xs font-semibold"
          >
            <ArrowLeft size={14} />
            Catalog
          </Link>
          <span className="font-mono text-xl font-bold text-ink">
            {product.itemNumberFormatted}
          </span>
          <h1 className="max-w-md truncate text-lg font-bold text-ink sm:text-xl">
            {product.title}
          </h1>
          <span className="chip border-line bg-info-bg text-info-fg">
            {product.edited_photos_ready ? "Photos Ready" : "Draft"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="chip border-line bg-card font-mono text-xs">
            Shop: {activeShop.shop_name}
          </div>
        </div>
      </header>

      {/* Split-Pane Studio Workbench */}
      <div className="flex flex-wrap gap-5 items-start">
        {/* Left Pane: Image2Image Scene Studio */}
        <SceneStudioPane
          workspaceId={workspace.id}
          product={product}
          initialVariants={variants}
        />

        {/* Right Pane: Vision Copywriter Workbench Placeholder (Ticket 09 Seam) */}
        <section
          aria-label="Vision copywriter"
          className="card flex flex-col gap-4 p-5 min-w-0"
          style={{ flex: "45 1 480px" }}
        >
          <div className="flex items-center justify-between border-b pb-3">
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-accent" />
              <h2 className="text-base font-bold text-ink">Vision Copywriter</h2>
            </div>
            <span className="chip border-line bg-accent-soft text-accent-text">
              Zero-Fluff
            </span>
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <label className="label">Etsy Listing Title</label>
              <input
                type="text"
                readOnly
                value={product.title}
                className="input cursor-default bg-bg-2"
              />
            </div>

            <div>
              <label className="label">Evidence-Backed Tags (1–13)</label>
              <div className="flex flex-wrap gap-1.5 p-2 rounded-control border bg-bg-2 min-h-[44px]">
                <span className="chip border-line bg-card font-mono text-xs">
                  handmade phone case
                </span>
                <span className="chip border-line bg-card font-mono text-xs">
                  aesthetic desk
                </span>
                <span className="chip border-line bg-card font-mono text-xs">
                  magsafe accessory
                </span>
              </div>
            </div>

            <div>
              <label className="label">Product Description</label>
              <textarea
                readOnly
                rows={6}
                value={product.description_text || "Awaiting vision copywriting extraction."}
                className="input cursor-default bg-bg-2 resize-none"
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

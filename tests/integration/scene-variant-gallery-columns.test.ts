import { describe, expect, it } from "vitest";
import { adminClient, createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";

async function seedVariantOwner() {
  const alice = await createOperator();
  const { workspaceId } = await ensureWorkspace(alice.client);
  const [shop] = await listShopProfiles(alice.client, workspaceId);
  const product = await alice.client
    .from("source_products")
    .insert({ workspace_id: workspaceId, shop_profile_id: shop.id, item_number: 1, source_key: "gallery-cols", title: "Mug" })
    .select("id")
    .single();
  if (product.error) throw product.error;
  return { alice, workspaceId, productId: product.data.id as string };
}

function variantRow(workspaceId: string, productId: string, extra: Record<string, unknown> = {}) {
  return {
    workspace_id: workspaceId,
    product_id: productId,
    provider: "google-nanobanana",
    model_id: "test",
    r2_key: `workspaces/${workspaceId}/products/${productId}/scenes/x.jpg`,
    public_url: "/api/storage/x",
    ...extra,
  };
}

describe("scene_variants position and alt_text columns", () => {
  it("enforces the alt text length and positive position checks", async () => {
    const { workspaceId, productId } = await seedVariantOwner();
    const admin = adminClient();

    const ok250 = await admin
      .from("scene_variants")
      .insert(variantRow(workspaceId, productId, { alt_text: "a".repeat(250), position: 1, approved: true }))
      .select("id, alt_text, position")
      .single();
    expect(ok250.error).toBeNull();
    expect(ok250.data?.alt_text).toHaveLength(250);

    const tooLong = await admin.from("scene_variants").insert(variantRow(workspaceId, productId, { alt_text: "a".repeat(251) }));
    expect(tooLong.error?.code).toBe("23514");

    const zero = await admin.from("scene_variants").insert(variantRow(workspaceId, productId, { position: 0 }));
    expect(zero.error?.code).toBe("23514");

    const nulls = await admin
      .from("scene_variants")
      .insert(variantRow(workspaceId, productId, { position: null, alt_text: null }))
      .select("position, alt_text")
      .single();
    expect(nulls.error).toBeNull();
    expect(nulls.data).toEqual({ position: null, alt_text: null });
  });

  it("hides and protects the new columns from another workspace", async () => {
    const { alice, workspaceId, productId } = await seedVariantOwner();
    const bob = await createOperator();
    await ensureWorkspace(bob.client);

    const own = await alice.client
      .from("scene_variants")
      .insert(variantRow(workspaceId, productId, { position: 1, alt_text: "Mug on a desk", approved: true }))
      .select("id")
      .single();
    expect(own.error).toBeNull();
    const variantId = own.data!.id as string;

    const seen = await bob.client.from("scene_variants").select("id, position, alt_text").eq("id", variantId);
    expect(seen.data).toEqual([]);

    const steal = await bob.client.from("scene_variants").update({ alt_text: "pwned", position: 9 }).eq("id", variantId).select();
    expect(steal.data).toEqual([]);

    const after = await alice.client.from("scene_variants").select("position, alt_text").eq("id", variantId).single();
    expect(after.data).toEqual({ position: 1, alt_text: "Mug on a desk" });
  });
});

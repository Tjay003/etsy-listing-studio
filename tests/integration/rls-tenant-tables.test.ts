import { describe, expect, it } from "vitest";
import { createOperator } from "../helpers/operators";
import { ensureWorkspace } from "@/services/workspace-service";
import { listShopProfiles } from "@/services/shop-profile-service";

describe("RLS on tenant-owned tables", () => {
  it("hides and protects source products, jobs and drafts across workspaces", async () => {
    const alice = await createOperator();
    const bob = await createOperator();
    const a = await ensureWorkspace(alice.client);
    await ensureWorkspace(bob.client);
    const [shop] = await listShopProfiles(alice.client, a.workspaceId);

    const product = await alice.client
      .from("source_products")
      .insert({ workspace_id: a.workspaceId, shop_profile_id: shop.id, item_number: 1, source_key: "k1", title: "Case" })
      .select("id")
      .single();
    expect(product.error).toBeNull();
    const productId = product.data!.id as string;

    const job = await alice.client
      .from("jobs")
      .insert({ workspace_id: a.workspaceId, product_id: productId, kind: "copywriting.create" })
      .select("id")
      .single();
    expect(job.error).toBeNull();

    for (const table of ["source_products", "jobs", "listing_drafts", "product_images", "scene_variants"]) {
      const seen = await bob.client.from(table).select("id");
      expect(seen.data, table).toEqual([]);
    }

    const steal = await bob.client.from("source_products").update({ title: "pwned" }).eq("id", productId).select();
    expect(steal.data).toEqual([]);
    const plant = await bob.client
      .from("source_products")
      .insert({ workspace_id: a.workspaceId, shop_profile_id: shop.id, item_number: 2, source_key: "k2" });
    expect(plant.error).not.toBeNull();

    const own = await alice.client.from("source_products").select("title").eq("id", productId).single();
    expect(own.data?.title).toBe("Case");
  });

  it("denies anonymous access and provisioning", async () => {
    const { createClient } = await import("@supabase/supabase-js");
    const { localSupabaseEnv } = await import("../helpers/supabase-env");
    const env = localSupabaseEnv();
    const anon = createClient(env.url, env.anon, { auth: { persistSession: false } });
    const read = await anon.from("workspaces").select("id");
    expect(read.data ?? []).toEqual([]);
    const rpc = await anon.rpc("ensure_workspace");
    expect(rpc.error).not.toBeNull();
  });
});

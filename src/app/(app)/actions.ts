"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { ACTIVE_SHOP_COOKIE, requireAppSession } from "@/lib/app-session";
import { isBillingEnabled } from "@/lib/feature-flags";
import { TOPUP_PACKAGES, topUpCredits, type TopUpPackage } from "@/services/credit-wallet-service";
import { createShopProfile, updateShopProfile } from "@/services/shop-profile-service";
import { type PricingRounding } from "@/lib/domain/pricing";
import { setCopywritingMode } from "@/services/workspace-service";

export interface FormState {
  error?: string;
  saved?: boolean;
}

export async function setActiveShop(shopId: string) {
  const { shopProfiles } = await requireAppSession();
  if (!shopProfiles.some((s) => s.id === shopId)) return;
  (await cookies()).set(ACTIVE_SHOP_COOKIE, shopId, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
}

export async function topUpAction(formData: FormData) {
  if (!isBillingEnabled()) {
    throw new Error("Self-serve top-up is disabled");
  }
  const { db, workspace } = await requireAppSession();
  const credits = Number(formData.get("credits")) as TopUpPackage;
  if (!TOPUP_PACKAGES.includes(credits)) return;
  await topUpCredits(db, workspace.id, credits);
  revalidatePath("/", "layout");
}

function readProfile(formData: FormData) {
  const text = (k: string) => String(formData.get(k) ?? "");
  const rawMultiplier = text("pricing_markup_multiplier").trim();
  const rawRounding = text("pricing_rounding").trim();
  return {
    shop_name: text("shop_name"),
    tagline: text("tagline"),
    brand_profile: text("brand_profile"),
    voice: text("voice"),
    description_structure: text("description_structure"),
    formatting_rules: text("formatting_rules"),
    seo_rules: text("seo_rules"),
    banned_language: text("banned_language"),
    policy_footer: text("policy_footer"),
    require_policy_footer: formData.get("require_policy_footer") === "on",
    google_sheets_webhook_url: text("google_sheets_webhook_url"),
    scene_design_theme: text("scene_design_theme"),
    scene_slots: (() => {
      const raw = formData.get("scene_slots");
      if (typeof raw !== "string" || !raw.trim()) return undefined;
      try {
        return JSON.parse(raw);
      } catch {
        return undefined;
      }
    })(),
    pricing_markup_multiplier: rawMultiplier === "" ? null : Number(rawMultiplier),
    pricing_rounding: (rawRounding || "none") as PricingRounding,
    next_item_number: Number(text("next_item_number") || 1),
  };
}

function messageOf(err: unknown) {
  if (err && typeof err === "object" && "issues" in err) {
    const issues = (err as { issues: { message: string }[] }).issues;
    return issues.map((i) => i.message).join(". ");
  }
  return err instanceof Error ? err.message : "Something went wrong";
}

export async function saveShopProfileAction(shopId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const { db, workspace } = await requireAppSession();
  try {
    await updateShopProfile(db, workspace.id, shopId, readProfile(formData));
  } catch (err) {
    return { error: messageOf(err) };
  }
  revalidatePath("/", "layout");
  return { saved: true };
}

export async function updateShopWebhookAction(shopId: string, webhookUrl: string): Promise<FormState> {
  const { db, workspace } = await requireAppSession();
  try {
    await updateShopProfile(db, workspace.id, shopId, {
      google_sheets_webhook_url: webhookUrl.trim(),
    });
    revalidatePath("/", "layout");
    return { saved: true };
  } catch (err) {
    return { error: messageOf(err) };
  }
}

export async function createShopProfileAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { db, workspace } = await requireAppSession();
  const shopName = String(formData.get("shop_name") ?? "").trim();
  let id: string;
  try {
    id = (await createShopProfile(db, workspace.id, { shop_name: shopName })).id;
  } catch (err) {
    return { error: messageOf(err) };
  }
  (await cookies()).set(ACTIVE_SHOP_COOKIE, id, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
  return { saved: true };
}

export async function setCopywritingModeAction(formData: FormData) {
  const { db, workspace } = await requireAppSession();
  const mode = formData.get("mode");
  if (mode !== "cli_queue" && mode !== "direct_api") return;
  await setCopywritingMode(db, workspace.id, mode);
  revalidatePath("/", "layout");
}

import { z } from "zod";
import { APPS_SCRIPT_WEBHOOK_HINT, isAppsScriptWebhookUrl } from "@/lib/apps-script-webhook";
import { type Db, NotFoundError } from "./errors";
import { SceneSlotsSchema, type SceneSlotConfig } from "@/lib/scene-blueprint";
import { PRICING_ROUNDING_OPTIONS, type PricingRounding } from "@/lib/domain/pricing";

export interface ShopProfile {
  id: string;
  workspace_id: string;
  shop_name: string;
  tagline: string;
  brand_profile: string;
  voice: string;
  description_structure: string;
  formatting_rules: string;
  seo_rules: string;
  banned_language: string;
  policy_footer: string;
  require_policy_footer: boolean;
  google_sheets_webhook_url: string;
  scene_design_theme: string;
  scene_slots?: SceneSlotConfig[];
  pricing_markup_multiplier?: number | null;
  pricing_rounding?: PricingRounding;
  next_item_number: number;
  created_at: string;
}

const webhookUrl = z
  .string()
  .trim()
  .refine(
    (v) => v === "" || isAppsScriptWebhookUrl(v),
    `Sheets webhook URL must be a Google Apps Script web app. ${APPS_SCRIPT_WEBHOOK_HINT}`,
  );

const shopProfileInput = z.object({
  shop_name: z.string().trim().min(1, "Shop name is required").max(120),
  tagline: z.string().max(240),
  brand_profile: z.string().max(4000),
  voice: z.string().max(4000),
  description_structure: z.string().max(4000),
  formatting_rules: z.string().max(4000),
  seo_rules: z.string().max(4000),
  banned_language: z.string().max(4000),
  policy_footer: z.string().max(4000),
  require_policy_footer: z.boolean(),
  google_sheets_webhook_url: webhookUrl,
  scene_design_theme: z.string().max(4000),
  scene_slots: SceneSlotsSchema.optional(),
  pricing_markup_multiplier: z
    .number()
    .positive("Markup multiplier must be greater than 0")
    .max(100, "Markup multiplier cannot exceed 100")
    .nullable()
    .optional(),
  pricing_rounding: z.enum(PRICING_ROUNDING_OPTIONS).optional(),
  next_item_number: z.number().int().min(1),
});

export type ShopProfileInput = z.infer<typeof shopProfileInput>;
export type UpdateShopProfileInput = Partial<ShopProfileInput>;

const createSchema = shopProfileInput.partial().required({ shop_name: true });
const updateSchema = shopProfileInput.partial();

export async function listShopProfiles(db: Db, workspaceId: string): Promise<ShopProfile[]> {
  const { data, error } = await db
    .from("shop_profiles")
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return data as unknown as ShopProfile[];
}

export async function getShopProfile(db: Db, workspaceId: string, id: string): Promise<ShopProfile> {
  const { data, error } = await db
    .from("shop_profiles")
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new NotFoundError("Shop profile");
  return data as unknown as ShopProfile;
}

export async function createShopProfile(
  db: Db,
  workspaceId: string,
  input: Partial<ShopProfileInput> & { shop_name: string },
): Promise<ShopProfile> {
  const values = createSchema.parse(input);
  const { data, error } = await db
    .from("shop_profiles")
    .insert({ ...values, workspace_id: workspaceId })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as unknown as ShopProfile;
}

export async function updateShopProfile(
  db: Db,
  workspaceId: string,
  id: string,
  patch: Partial<ShopProfileInput>,
): Promise<ShopProfile> {
  const values = updateSchema.parse(patch);
  const { data, error } = await db
    .from("shop_profiles")
    .update(values)
    .eq("workspace_id", workspaceId)
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new NotFoundError("Shop profile");
  return data as unknown as ShopProfile;
}
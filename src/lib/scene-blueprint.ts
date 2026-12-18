import { z } from "zod";

export type SceneSlotMode = "auto" | "custom";

export interface SceneSlotConfig {
  id: string;
  label: string;
  mode: SceneSlotMode;
  prompt: string;
  enabled: boolean;
  templateImageKey?: string | null;
  templateImageName?: string | null;
}

export const SceneSlotConfigSchema = z.object({
  id: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(80),
  mode: z.enum(["auto", "custom"]),
  prompt: z.string().max(1500),
  enabled: z.boolean(),
  templateImageKey: z.string().max(500).nullable().optional(),
  templateImageName: z.string().max(120).nullable().optional(),
});

export const SceneSlotsSchema = z.array(SceneSlotConfigSchema).max(10);

export const DEFAULT_SCENE_SLOTS: SceneSlotConfig[] = [
  {
    id: "scene-1",
    label: "Hero Thumbnail",
    mode: "auto",
    prompt: "",
    enabled: true,
  },
  {
    id: "scene-2",
    label: "Lifestyle In-Use",
    mode: "auto",
    prompt: "",
    enabled: true,
  },
  {
    id: "scene-3",
    label: "Detail & Craftsmanship",
    mode: "auto",
    prompt: "",
    enabled: true,
  },
  {
    id: "scene-4",
    label: "Scale & Styling",
    mode: "auto",
    prompt: "",
    enabled: true,
  },
];

export const ETSY_6_SCENE_SLOTS: SceneSlotConfig[] = [
  ...DEFAULT_SCENE_SLOTS,
  {
    id: "scene-5",
    label: "Warm Evening / Mood",
    mode: "auto",
    prompt: "",
    enabled: true,
  },
  {
    id: "scene-6",
    label: "Alternate Angle / Gift Context",
    mode: "auto",
    prompt: "",
    enabled: true,
  },
];

export function resolveEffectiveSceneSlots(
  slots?: SceneSlotConfig[] | null
): SceneSlotConfig[] {
  const effective = (slots ?? [])
    .filter((s) => s.enabled && s.label.trim().length > 0)
    .slice(0, 10);

  return effective.length > 0 ? effective : DEFAULT_SCENE_SLOTS;
}

export function cloneSceneSlots(
  slots: readonly SceneSlotConfig[]
): SceneSlotConfig[] {
  return slots.map((slot) => ({ ...slot }));
}

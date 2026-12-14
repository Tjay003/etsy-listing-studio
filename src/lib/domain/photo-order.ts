/**
 * Gallery Order: the product's approved Scene Variants sorted by `position`
 * (nulls last), then `created_at`, then `id`. Index 1 is the Main Photo, the
 * photo Etsy uses as the search thumbnail. Client-safe: no server imports.
 */

/** Etsy shows at most this many photos per listing. More is warned, never blocked. */
export const ETSY_MAX_PHOTOS = 20;

/** Scene Preset names, kept in step with `SCENE_PRESETS` in image-provider-adapter.ts. */
export const SCENE_PRESET_NAMES: Readonly<Record<string, string>> = {
  marble_wood_hero: "Marble & wood hero",
  hand_held_lifestyle: "Hand-held lifestyle",
  desk_flat_lay: "Desk flat-lay",
  warm_daily_context: "Warm daily context",
};

export interface GalleryOrderable {
  id: string;
  approved?: boolean | null;
  position?: number | null;
  created_at?: string | null;
}

export function orderGalleryPhotos<T extends GalleryOrderable>(variants: readonly T[]): T[] {
  return variants
    .filter((v) => Boolean(v.approved))
    .sort((a, b) => {
      const pa = a.position ?? null;
      const pb = b.position ?? null;
      if (pa !== pb) {
        if (pa === null) return 1;
        if (pb === null) return -1;
        return pa - pb;
      }
      const ca = a.created_at ?? "";
      const cb = b.created_at ?? "";
      if (ca !== cb) return ca < cb ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/**
 * Positions for approved photos that have none yet, appended after the current
 * maximum in `created_at`, then `id` order. The plan depends only on the rows,
 * not on the order they arrive in, so two uploads that finish at the same time
 * compute the same numbers instead of both taking `max + 1`.
 */
export function planMissingGalleryPositions(
  variants: readonly GalleryOrderable[]
): Array<{ id: string; position: number }> {
  const approved = variants.filter((v) => Boolean(v.approved));
  let next = approved.reduce((max, v) => (v.position != null && v.position > max ? v.position : max), 0) + 1;
  return orderGalleryPhotos(approved.filter((v) => v.position == null)).map((v) => ({ id: v.id, position: next++ }));
}

/**
 * The Scene Preset name for a photo, or a generic label for drop-backs and
 * unknown presets: `main photo` at position 1, `photo` after that.
 */
export function sceneLabel(presetKey: string | null | undefined, position: number): string {
  const name = presetKey ? SCENE_PRESET_NAMES[presetKey] : undefined;
  if (name) return name;
  return position === 1 ? "main photo" : "photo";
}

function slugify(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/** `01-main.jpg` for the Main Photo; `NN-<label-slug>.<ext>` after it. */
export function galleryFileName(index: number, label: string, ext = "jpg"): string {
  const nn = String(index).padStart(2, "0");
  if (index === 1) return `${nn}-main.${ext}`;
  return `${nn}-${slugify(label) || "photo"}.${ext}`;
}

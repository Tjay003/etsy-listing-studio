/**
 * Alt Text: per-photo descriptive text for Etsy. Built from a template, never
 * from AI, so it adds no AI or credit cost. Client-safe: no server imports.
 *
 * Stored meaning (`scene_variants.alt_text`):
 * - `null` = use the template default (computed on read, so it follows title edits)
 * - `""`   = the Operator chose blank, so Etsy writes its own
 * - other  = used as written (trimmed)
 */
import { sceneLabel } from "./photo-order";

/** Etsy's alt text limit per photo. */
export const ALT_TEXT_MAX = 250;

export interface AltTextContext {
  listingTitle: string | null | undefined;
  presetKey: string | null | undefined;
  /** 1-based Gallery Order position. */
  position: number;
}

const SEPARATOR = " – ";

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Cuts to at most `max` characters at a word boundary, with no dangling dash. */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 0) return "";
  const slice = text.slice(0, max + 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 0 ? slice.slice(0, lastSpace) : text.slice(0, max);
  return cut.replace(/[\s\-–—,;:]+$/u, "");
}

function photoLabel(presetKey: string | null | undefined, position: number): string {
  const label = sceneLabel(presetKey, position);
  return label === "photo" ? `photo ${position}` : label;
}

export function defaultAltText(ctx: AltTextContext): string {
  const label = photoLabel(ctx.presetKey, ctx.position);
  const title = collapse(ctx.listingTitle ?? "");
  if (!title) return cutAtWord(label, ALT_TEXT_MAX);

  const full = `${title}${SEPARATOR}${label}`;
  if (full.length <= ALT_TEXT_MAX) return full;

  const titleBudget = ALT_TEXT_MAX - SEPARATOR.length - label.length;
  const shortTitle = cutAtWord(title, titleBudget);
  return shortTitle ? `${shortTitle}${SEPARATOR}${label}` : cutAtWord(label, ALT_TEXT_MAX);
}

export function resolveAltText(stored: string | null | undefined, ctx: AltTextContext): string {
  if (stored === null || stored === undefined) return defaultAltText(ctx);
  return stored.trim();
}

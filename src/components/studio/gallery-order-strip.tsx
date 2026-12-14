"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, GripVertical, RotateCcw } from "lucide-react";
import type { SceneVariantRecord } from "@/services/scene-generation-service";
import { ETSY_MAX_PHOTOS, sceneLabel } from "@/lib/domain/photo-order";
import { ALT_TEXT_MAX, defaultAltText } from "@/lib/domain/alt-text";

export interface GalleryOrderStripProps {
  /** Approved Scene Variants already in Gallery Order (see `orderGalleryPhotos`). */
  photos: SceneVariantRecord[];
  listingTitle: string;
  onReorder: (orderedIds: string[]) => void;
  /** Resolves false when the save failed, so the field rolls back. */
  onSaveAltText: (variantId: string, altText: string | null) => Promise<boolean>;
}

function moveItem(ids: string[], from: number, to: number): string[] {
  const next = [...ids];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * The Operator's Gallery Order: drag (or use the arrow buttons) to reorder the
 * approved photos. Photo #1 is the Main Photo, Etsy's search thumbnail. Each
 * photo has an Alt Text box with a template default (no AI).
 */
export function GalleryOrderStrip({
  photos,
  listingTitle,
  onReorder,
  onSaveAltText,
}: GalleryOrderStripProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const ids = photos.map((p) => p.id);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= ids.length || from === to) return;
    onReorder(moveItem(ids, from, to));
  };

  return (
    <section
      aria-labelledby="gallery-order-heading"
      className="flex flex-col gap-2.5 rounded-control border-2 bg-bg-2 p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="gallery-order-heading" className="text-sm font-bold text-ink">
          Gallery order
        </h3>
        <span className="font-mono text-[10px] text-muted">
          DRAG OR USE THE ARROWS · #1 IS YOUR ETSY THUMBNAIL
        </span>
      </div>

      {photos.length > ETSY_MAX_PHOTOS && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-control border border-line bg-warn-bg p-2.5 text-xs font-semibold text-warn-fg"
        >
          <AlertCircle size={15} className="shrink-0" />
          <span>
            Etsy shows up to {ETSY_MAX_PHOTOS} photos. Photos after #{ETSY_MAX_PHOTOS} won&apos;t be
            used on Etsy.
          </span>
        </div>
      )}

      <ol className="flex flex-col gap-2.5">
        {photos.map((photo, index) => {
          const position = index + 1;
          const isMain = position === 1;
          const isOver = overIndex === index && dragIndex !== null && dragIndex !== index;
          return (
            <li
              key={photo.id}
              data-gallery-position={position}
              onDragOver={(e) => {
                if (dragIndex === null) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overIndex !== index) setOverIndex(index);
              }}
              onDragLeave={() => {
                if (overIndex === index) setOverIndex(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null) move(dragIndex, index);
                setDragIndex(null);
                setOverIndex(null);
              }}
              className={`flex gap-3 rounded-control border-2 bg-card p-2 shadow-hard-sm ${
                isOver ? "border-accent" : ""
              } ${dragIndex === index ? "opacity-60" : ""}`}
            >
              {/* The thumbnail is the drag handle, so selecting alt text never starts a drag. */}
              <div
                draggable
                onDragStart={(e) => {
                  setDragIndex(index);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", photo.id);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setOverIndex(null);
                }}
                title="Drag to reorder"
                className="flex shrink-0 flex-col items-center gap-1"
              >
                <div className="relative h-20 w-20 cursor-grab overflow-hidden rounded-control border bg-bg-2 active:cursor-grabbing">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.public_url}
                    alt={`Gallery photo ${position}`}
                    className="h-full w-full object-cover"
                    draggable={false}
                  />
                  <span className="absolute left-1 top-1 rounded-full border border-ink bg-card px-1.5 font-mono text-[10px] font-bold text-ink">
                    #{position}
                  </span>
                </div>
                <GripVertical size={14} className="text-muted" aria-hidden="true" />
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {isMain && (
                    <span className="inline-flex items-center rounded-full border border-ink bg-accent px-2 py-0.5 text-[11px] font-bold text-accent-on">
                      Main photo
                    </span>
                  )}
                  <span className="truncate font-mono text-[10px] font-bold text-muted">
                    {sceneLabel(photo.preset_key, position).toUpperCase()}
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Move photo ${position} earlier`}
                      title="Move earlier"
                      disabled={index === 0}
                      onClick={() => move(index, index - 1)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-control border bg-card text-ink hover:bg-bg-2 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move photo ${position} later`}
                      title="Move later"
                      disabled={index === photos.length - 1}
                      onClick={() => move(index, index + 1)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-control border bg-card text-ink hover:bg-bg-2 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                    >
                      <ArrowDown size={14} />
                    </button>
                  </div>
                </div>

                <AltTextField
                  photo={photo}
                  position={position}
                  listingTitle={listingTitle}
                  onSave={onSaveAltText}
                />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function AltTextField({
  photo,
  position,
  listingTitle,
  onSave,
}: {
  photo: SceneVariantRecord;
  position: number;
  listingTitle: string;
  onSave: GalleryOrderStripProps["onSaveAltText"];
}) {
  const fallback = defaultAltText({ listingTitle, presetKey: photo.preset_key, position });
  const stored = photo.alt_text ?? null;
  const shown = stored ?? fallback;
  const [value, setValue] = useState(shown);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(shown);
  }, [shown]);

  const isDefault = stored === null && value === fallback;
  const fieldId = `alt-text-${photo.id}`;
  const hintId = `${fieldId}-hint`;

  const save = async (next: string | null) => {
    setSaving(true);
    const ok = await onSave(photo.id, next);
    setSaving(false);
    if (!ok) setValue(shown);
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <label htmlFor={fieldId} className="text-xs font-bold text-ink">
          Alt text<span className="sr-only"> for photo {position}</span>
        </label>
        {isDefault && (
          <span className="rounded-full border border-line px-1.5 font-mono text-[10px] text-muted">
            default
          </span>
        )}
        <span className="ml-auto font-mono text-[10px] text-muted" aria-live="polite">
          {value.length}/{ALT_TEXT_MAX}
        </span>
      </div>
      <textarea
        id={fieldId}
        rows={2}
        maxLength={ALT_TEXT_MAX}
        value={value}
        disabled={saving}
        aria-describedby={hintId}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => {
          if (value === shown) return;
          void save(value);
        }}
        className="w-full resize-y rounded-control border bg-card px-2.5 py-1.5 text-xs text-ink shadow-hard-xs placeholder:text-muted"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id={hintId} className="text-[11px] text-muted">
          Leave empty to let Etsy write it.
        </span>
        <button
          type="button"
          onClick={() => void save(null)}
          disabled={saving || stored === null}
          aria-label={`Reset alt text for photo ${position} to default`}
          className="inline-flex items-center gap-1 text-[11px] font-bold text-ink underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
        >
          <RotateCcw size={12} />
          Reset to default
        </button>
      </div>
    </div>
  );
}

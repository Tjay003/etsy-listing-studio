"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react";
import { SupplierImage } from "@/components/supplier-image";

export interface LightboxImageItem {
  id: string;
  url: string;
  label: string;
  role?: string;
  isSizing?: boolean;
  isRef?: boolean;
}

export interface ImageZoomLightboxProps {
  open: boolean;
  images: LightboxImageItem[];
  currentIndex: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onToggleSizing?: (imageId: string) => void;
  onSetRef?: (imageId: string) => void;
}

export function ImageZoomLightbox({
  open,
  images,
  currentIndex,
  onIndexChange,
  onClose,
  onToggleSizing,
  onSetRef,
}: ImageZoomLightboxProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 });

  const safeIndex =
    images.length > 0 ? Math.max(0, Math.min(currentIndex, images.length - 1)) : 0;
  const current = images[safeIndex];

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [safeIndex, open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && images.length > 1) {
        onIndexChange((safeIndex - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight" && images.length > 1) {
        onIndexChange((safeIndex + 1) % images.length);
      } else if (e.key === "+" || e.key === "=") {
        setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))));
      } else if (e.key === "-") {
        setZoom((z) => {
          const next = Math.max(1, Number((z - 0.5).toFixed(2)));
          if (next === 1) setPan({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === "0") {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, images.length, safeIndex, onClose, onIndexChange]);

  if (!open || !current) return null;

  function adjustZoom(delta: number) {
    setZoom((prev) => {
      const next = Math.max(1, Math.min(4, Number((prev + delta).toFixed(2))));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/75 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={current.label}
        className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-card border-2 border-line bg-card text-ink shadow-hard-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line bg-bg-2 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="rounded-control border border-line bg-card px-2 py-0.5 font-mono text-xs font-bold">
              {safeIndex + 1} / {images.length}
            </span>
            {current.role && (
              <span className="rounded-control border border-line bg-card px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase">
                {current.role}
              </span>
            )}
            <span className="truncate text-xs font-semibold text-ink">
              {current.label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onToggleSizing && (
              <button
                type="button"
                onClick={() => onToggleSizing(current.id)}
                className={`rounded-control border border-line px-2 py-1 text-xs font-bold cursor-pointer ${
                  current.isSizing
                    ? "bg-info-bg text-info-fg"
                    : "bg-card text-ink hover:bg-bg"
                }`}
              >
                📐 {current.isSizing ? "Sizing Pinned" : "Pin Sizing"}
              </button>
            )}
            {onSetRef && (
              <button
                type="button"
                onClick={() => onSetRef(current.id)}
                className={`rounded-control border border-line px-2 py-1 text-xs font-bold cursor-pointer ${
                  current.isRef
                    ? "bg-accent text-accent-on"
                    : "bg-card text-ink hover:bg-bg"
                }`}
              >
                {current.isRef ? "REF" : "Use as ref"}
              </button>
            )}

            <div className="mx-1 h-5 w-px bg-hair" aria-hidden="true" />

            <button
              type="button"
              onClick={() => adjustZoom(-0.5)}
              disabled={zoom <= 1}
              aria-label="Zoom out"
              className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-line bg-card text-ink hover:bg-accent-soft disabled:opacity-40 cursor-pointer"
            >
              <ZoomOut size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title="Reset zoom (0)"
              className="min-w-[52px] rounded-control border border-line bg-card px-2 py-1 font-mono text-xs font-bold hover:bg-accent-soft cursor-pointer"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => adjustZoom(0.5)}
              disabled={zoom >= 4}
              aria-label="Zoom in"
              className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-line bg-card text-ink hover:bg-accent-soft disabled:opacity-40 cursor-pointer"
            >
              <ZoomIn size={15} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close lightbox"
              className="ml-1 inline-flex h-8 w-8 items-center justify-center rounded-control border-2 border-line bg-card text-ink hover:bg-accent-soft cursor-pointer"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Viewport */}
        <div
          className={`relative flex-1 overflow-hidden bg-bg-2 select-none flex items-center justify-center ${
            zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
          }`}
          onWheel={(e) => {
            e.preventDefault();
            adjustZoom(e.deltaY < 0 ? 0.25 : -0.25);
          }}
          onDoubleClick={() => {
            if (zoom > 1) {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            } else {
              setZoom(2);
            }
          }}
          onPointerDown={(e) => {
            if (zoom <= 1) return;
            dragRef.current = {
              active: true,
              startX: e.clientX,
              startY: e.clientY,
              originX: pan.x,
              originY: pan.y,
            };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.active) return;
            setPan({
              x: dragRef.current.originX + (e.clientX - dragRef.current.startX),
              y: dragRef.current.originY + (e.clientY - dragRef.current.startY),
            });
          }}
          onPointerUp={() => {
            dragRef.current.active = false;
          }}
          onPointerLeave={() => {
            dragRef.current.active = false;
          }}
        >
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "center center",
            }}
            className="flex h-full w-full items-center justify-center p-4 transition-transform duration-75"
          >
            <SupplierImage
              src={current.url}
              alt={current.label}
              draggable={false}
              className="max-h-full max-w-full object-contain"
            />
          </div>

          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={() =>
                  onIndexChange((safeIndex - 1 + images.length) % images.length)
                }
                aria-label="Previous image"
                className="absolute left-3 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full border-2 border-line bg-card/95 text-ink shadow-hard-sm hover:bg-accent-soft cursor-pointer"
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onIndexChange((safeIndex + 1) % images.length)}
                aria-label="Next image"
                className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full border-2 border-line bg-card/95 text-ink shadow-hard-sm hover:bg-accent-soft cursor-pointer"
              >
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        {/* Bottom Hint */}
        <div className="flex items-center justify-between border-t-2 border-line bg-bg-2 px-4 py-2 text-[11px] text-muted">
          <span>Scroll or double-click to zoom · Drag to pan when zoomed</span>
          <span>Esc to close · ←/→ to switch photos</span>
        </div>
      </div>
    </div>
  );
}

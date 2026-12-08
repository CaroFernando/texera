import { useEffect, useRef, useState, useContext, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X, ExternalLink } from "lucide-react";
import { ChatImagesContext, type ImageResolver } from "./image-context";
import { thumbnailSize } from "./image-model";

export function ChatImagesProvider({ resolve, children }: { resolve: ImageResolver; children: ReactNode }) {
  return <ChatImagesContext.Provider value={resolve}>{children}</ChatImagesContext.Provider>;
}

const FALLBACK_BOX = { width: 240, height: 160 };

export interface ChatImageProps {
  attachmentId: string;
  alt?: string;
  width?: number;
  height?: number;
}

/** An image in a message: a thumbnail (skeleton while loading) that opens a full-size lightbox. */
export function ChatImage({ attachmentId, alt, width, height }: ChatImageProps) {
  const resolve = useContext(ChatImagesContext);
  const [open, setOpen] = useState(false);
  const label = alt && alt.trim() ? alt : "Image";
  const size = thumbnailSize(width, height);
  const box = size ?? FALLBACK_BOX;
  const state = resolve ? resolve(attachmentId) : { url: null, loading: false, error: "Images are unavailable" };

  if (state.error || (!state.url && !state.loading)) {
    return (
      <span
        role="img"
        aria-label={`${label} (unavailable)`}
        style={{ width: box.width, height: box.height }}
        className="inline-flex items-center justify-center rounded-[14px] border border-line bg-paper text-[12px] text-ink-3"
      >
        Image unavailable
      </span>
    );
  }

  if (!state.url) {
    return (
      <span
        role="status"
        aria-label="Loading image"
        style={{ width: box.width, height: box.height }}
        className="block animate-pulse rounded-[14px] bg-ink/[0.06]"
      />
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Open ${label}`}
        className="block cursor-zoom-in overflow-hidden rounded-[14px] border border-line bg-paper"
      >
        <img
          src={state.url}
          alt={label}
          width={size?.width}
          height={size?.height}
          className="block h-auto max-h-[240px] max-w-[360px] object-contain"
        />
      </button>
      {open && <ImageLightbox url={state.url} alt={label} onClose={() => setOpen(false)} />}
    </>
  );
}

function ImageLightbox({ url, alt, onClose }: { url: string; alt: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };
  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={alt}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex max-h-full max-w-full flex-col gap-2 outline-none"
      >
        <div className="flex justify-end gap-2">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md bg-surface px-2 py-1 text-[12px] text-ink"
          >
            <ExternalLink size={12} aria-hidden="true" />
            Open in new tab
          </a>
          <button
            type="button"
            aria-label="Close image"
            onClick={onClose}
            className="grid size-7 cursor-pointer place-items-center rounded-md bg-surface text-ink"
          >
            <X size={14} />
          </button>
        </div>
        <img src={url} alt={alt} className="max-h-[85vh] max-w-[92vw] rounded-[14px] bg-white object-contain" />
      </div>
    </div>,
    document.body,
  );
}

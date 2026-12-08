import { X } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/components/ui/cn";

export interface PendingImage {
  key: string;
  name: string;
  /** Object URL of the local file, for the thumbnail. */
  previewUrl: string;
  status: "uploading" | "done" | "error";
  error?: string;
  attachmentId?: string;
  width?: number;
  height?: number;
}

/** Thumbnails of images waiting to be sent, each with upload state and a remove button. */
export function PendingImages({ images, onRemove }: { images: PendingImage[]; onRemove: (key: string) => void }) {
  return (
    <ul aria-label="Attachments" className="flex flex-wrap gap-2 px-2.5 pt-2.5">
      {images.map(img => (
        <li
          key={img.key}
          data-status={img.status}
          className={cn(
            "relative size-16 overflow-hidden rounded-[12px] border border-line bg-paper",
            img.status === "error" && "border-err",
          )}
        >
          {img.previewUrl ? (
            <img src={img.previewUrl} alt={img.name} className="size-full object-cover" />
          ) : (
            <span className="flex size-full items-center justify-center p-1 text-center text-[10px] text-ink-3">
              {img.name}
            </span>
          )}
          {img.status === "uploading" && (
            <span className="absolute inset-0 flex items-center justify-center bg-surface/70">
              <Spinner size={14} label={`Uploading ${img.name}`} />
            </span>
          )}
          {img.status === "error" && (
            <span
              role="img"
              aria-label={`Upload failed: ${img.name}`}
              title={img.error}
              className="absolute inset-0 flex items-center justify-center bg-err/20 text-[10px] font-semibold text-err"
            >
              Failed
            </span>
          )}
          <button
            type="button"
            aria-label={`Remove ${img.name}`}
            onClick={() => onRemove(img.key)}
            className="absolute top-0.5 right-0.5 grid size-5 cursor-pointer place-items-center rounded-full bg-surface/90 text-ink hover:bg-surface"
          >
            <X size={11} />
          </button>
        </li>
      ))}
    </ul>
  );
}

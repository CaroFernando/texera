import { ATTACHMENT_MEDIA_TYPES, MAX_ATTACHMENT_BYTES } from "@texera-v2/protocol";

/** Largest inline thumbnail box; images keep their aspect ratio inside it. */
export const THUMB_MAX = { width: 360, height: 240 } as const;

/** Thumbnail size for a known image size, or null when the size is unknown. Never scales up. */
export function thumbnailSize(width?: number, height?: number): { width: number; height: number } | null {
  if (!width || !height) return null;
  const scale = Math.min(1, THUMB_MAX.width / width, THUMB_MAX.height / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Why a file cannot be attached, or null when it can. */
export function attachmentProblem(file: { name: string; type: string; size: number }): string | null {
  if (!(ATTACHMENT_MEDIA_TYPES as readonly string[]).includes(file.type)) {
    return `${file.name}: use a PNG, JPEG, WebP or GIF image`;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `${file.name} is larger than 5 MB`;
  }
  return null;
}

/** What the upload callback returns for an image that reached the attachment store. */
export interface UploadedImage {
  attachmentId: string;
  width?: number;
  height?: number;
}

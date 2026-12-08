import { createContext } from "react";

export interface ImageState {
  /** Object or http URL once the bytes are available. */
  url: string | null;
  loading: boolean;
  error?: string;
}

/** Maps an attachment id to what the chat should show for it. */
export type ImageResolver = (attachmentId: string) => ImageState;

/** Null when no provider is mounted: images then show an "unavailable" placeholder. */
export const ChatImagesContext = createContext<ImageResolver | null>(null);

/** Attachment store as the agent runtime uses it (implemented by src/attachments/service.ts). */
import type { Attachment } from "@texera-v2/protocol";

export interface StoredBytes {
  bytes: Uint8Array;
  mediaType: Attachment["mediaType"];
}

export interface AttachmentPort {
  /**
   * Bytes of an attachment that belongs to `chatId`, or null when it does not exist or belongs to another chat
   * (a message may only show images uploaded to its own chat).
   */
  read(id: string, chatId: string): Promise<StoredBytes | null>;
  /** Stores an image the agent produced (createdByUid null). */
  create(input: {
    chatId: string;
    bytes: Uint8Array;
    mediaType: Attachment["mediaType"];
    name?: string;
    width?: number;
    height?: number;
  }): Promise<Attachment>;
}

import { ATTACHMENT_MEDIA_TYPES, MAX_ATTACHMENT_BYTES, type Attachment, type SessionUser } from "@texera-v2/protocol";
import type { AttachmentPort, StoredBytes } from "./port";
import type { AccessChecker } from "../chat/access";
import { AccessError } from "../chat/access";
import type { ChatRepo } from "../chat/repo";
import type { AttachmentRepo, StoredAttachment } from "./repo";
import { imageSize, sniffMediaType } from "./sniff";

type MediaType = Attachment["mediaType"];

/** An error the HTTP layer maps to a status code. */
export class AttachmentError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 413 | 415 | 502,
    message: string,
  ) {
    super(message);
    this.name = "AttachmentError";
  }
}

export interface AttachmentServiceDeps {
  repo: AttachmentRepo;
  chats: Pick<ChatRepo, "getChat">;
  access: AccessChecker;
  now?: () => Date;
}

/** Per-chat limits for people's uploads: 200 images or 200 MB, whichever comes first. */
export const MAX_IMAGES_PER_CHAT = 200;
export const MAX_BYTES_PER_CHAT = 200 * 1024 * 1024;
/** Images older than this are deleted by purgeOldAttachments (run at startup). */
export const ATTACHMENT_RETENTION_DAYS = 90;

export interface AttachmentService extends AttachmentPort {
  /** Deletes images older than ATTACHMENT_RETENTION_DAYS. Messages that cite them then show a missing image. */
  purgeOldAttachments(): Promise<number>;
  /** A person's upload into a chat they may use. */
  upload(
    user: SessionUser,
    token: string,
    chatId: string,
    bytes: Uint8Array,
    mediaType: string,
    name?: string,
  ): Promise<Attachment>;
  /** The bytes of an attachment, for someone who may use its chat. */
  get(user: SessionUser, token: string, id: string): Promise<StoredBytes & { name: string | null; id: string }>;
}

export const toDto = (a: StoredAttachment): Attachment => ({
  id: a.id,
  chatId: a.chatId,
  mediaType: a.mediaType,
  size: a.size,
  name: a.name,
  width: a.width,
  height: a.height,
  createdAt: a.createdAt.toISOString(),
});

const isMediaType = (v: string): v is MediaType => (ATTACHMENT_MEDIA_TYPES as readonly string[]).includes(v);

export function createAttachmentService(deps: AttachmentServiceDeps): AttachmentService {
  const { repo, chats, access } = deps;
  const now = deps.now ?? (() => new Date());

  /** Chat access as the chat routes apply it (Texera decides through the workflow). */
  async function checkChat(user: SessionUser, token: string, chatId: string): Promise<{ wid: number }> {
    const chat = await chats.getChat(chatId);
    if (!chat) throw new AttachmentError(404, "Chat not found");
    // A private chat (spec 11) is its owner's alone; for anyone else it does not exist.
    if (chat.visibility === "private" && chat.ownerUid !== user.uid) throw new AttachmentError(404, "Chat not found");
    try {
      await access.check(user, token, chat.wid);
    } catch (err) {
      if (err instanceof AccessError) {
        if (err.status === 502) throw new AttachmentError(502, err.message);
        if (err.status === 404) throw new AttachmentError(404, "Chat not found");
        throw new AttachmentError(403, "No access to this chat");
      }
      throw err;
    }
    return { wid: chat.wid };
  }

  async function store(input: {
    chatId: string;
    bytes: Uint8Array;
    mediaType: MediaType;
    name?: string;
    width?: number;
    height?: number;
    createdByUid: number | null;
  }): Promise<StoredAttachment> {
    return repo.insert({
      chatId: input.chatId,
      mediaType: input.mediaType,
      size: input.bytes.length,
      name: input.name ?? null,
      width: input.width ?? null,
      height: input.height ?? null,
      createdByUid: input.createdByUid,
      createdAt: now(),
      bytes: input.bytes,
    });
  }

  return {
    async upload(user, token, chatId, bytes, mediaType, name) {
      await checkChat(user, token, chatId);
      if (!isMediaType(mediaType)) {
        throw new AttachmentError(415, `Images must be ${ATTACHMENT_MEDIA_TYPES.join(", ")}`);
      }
      if (bytes.length > MAX_ATTACHMENT_BYTES) {
        throw new AttachmentError(413, `Images are limited to ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MiB`);
      }
      if (bytes.length === 0) throw new AttachmentError(400, "The image is empty");
      const usage = await repo.usage(chatId);
      if (usage.count >= MAX_IMAGES_PER_CHAT || usage.bytes + bytes.length > MAX_BYTES_PER_CHAT) {
        throw new AttachmentError(413, "This chat has too many images");
      }
      if (sniffMediaType(bytes) !== mediaType) {
        throw new AttachmentError(415, `The data is not a ${mediaType} image`);
      }
      const size = imageSize(bytes, mediaType);
      const stored = await store({
        chatId,
        bytes,
        mediaType,
        name: name?.slice(0, 200),
        width: size?.width,
        height: size?.height,
        createdByUid: user.uid,
      });
      return toDto(stored);
    },

    async create(input) {
      const stored = await store({
        chatId: input.chatId,
        bytes: input.bytes,
        mediaType: input.mediaType,
        name: input.name,
        width: input.width,
        height: input.height,
        createdByUid: null,
      });
      return toDto(stored);
    },

    async purgeOldAttachments() {
      const cutoff = new Date(now().getTime() - ATTACHMENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
      return repo.deleteCreatedBefore(cutoff);
    },

    async read(id, chatId) {
      const row = await repo.get(id);
      // Only images of this chat: a message in one chat cannot pull an image uploaded to another.
      if (!row || row.chatId !== chatId) return null;
      return { bytes: row.bytes, mediaType: row.mediaType };
    },

    async get(user, token, id) {
      const row = await repo.get(id);
      if (!row) throw new AttachmentError(404, "Attachment not found");
      await checkChat(user, token, row.chatId);
      return { bytes: row.bytes, mediaType: row.mediaType, name: row.name, id: row.id };
    },
  };
}

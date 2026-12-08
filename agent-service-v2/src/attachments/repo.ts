import { eq, lt, sql } from "drizzle-orm";
import type { Attachment } from "@texera-v2/protocol";
import type { createDb } from "../db/client";
import { attachment } from "../db/schema";

type Db = ReturnType<typeof createDb>["db"];
type MediaType = Attachment["mediaType"];

export interface StoredAttachment {
  id: string;
  chatId: string;
  mediaType: MediaType;
  size: number;
  name: string | null;
  width: number | null;
  height: number | null;
  /** uid of the uploader; null for images the agent rendered. */
  createdByUid: number | null;
  createdAt: Date;
  bytes: Uint8Array;
}

export interface NewAttachment extends Omit<StoredAttachment, "id"> {}

export interface AttachmentRepo {
  insert(input: NewAttachment): Promise<StoredAttachment>;
  get(id: string): Promise<StoredAttachment | null>;
  /** Number of images in a chat and their total size. */
  usage(chatId: string): Promise<{ count: number; bytes: number }>;
  /** Deletes images created before `cutoff`; returns how many. */
  deleteCreatedBefore(cutoff: Date): Promise<number>;
}

export function createMemoryAttachmentRepo(): AttachmentRepo {
  const rows = new Map<string, StoredAttachment>();
  let seq = 0;
  return {
    async insert(input) {
      seq++;
      const row: StoredAttachment = {
        ...input,
        bytes: new Uint8Array(input.bytes),
        id: `40000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
      };
      rows.set(row.id, row);
      return { ...row, bytes: new Uint8Array(row.bytes) };
    },
    async get(id) {
      const row = rows.get(id);
      return row ? { ...row, bytes: new Uint8Array(row.bytes) } : null;
    },
    async usage(chatId) {
      const inChat = [...rows.values()].filter(r => r.chatId === chatId);
      return { count: inChat.length, bytes: inChat.reduce((n, r) => n + r.size, 0) };
    },
    async deleteCreatedBefore(cutoff) {
      let deleted = 0;
      for (const [id, row] of rows) {
        if (row.createdAt < cutoff) {
          rows.delete(id);
          deleted++;
        }
      }
      return deleted;
    },
  };
}

export function createDrizzleAttachmentRepo(db: Db): AttachmentRepo {
  const toRow = (r: typeof attachment.$inferSelect): StoredAttachment => ({
    id: r.id,
    chatId: r.chatId,
    mediaType: r.mediaType as MediaType,
    size: r.size,
    name: r.name,
    width: r.width,
    height: r.height,
    createdByUid: r.createdByUid,
    createdAt: r.createdAt,
    bytes: new Uint8Array(r.bytes),
  });
  return {
    async insert(input) {
      const [row] = await db
        .insert(attachment)
        .values({
          chatId: input.chatId,
          mediaType: input.mediaType,
          size: input.size,
          name: input.name,
          width: input.width,
          height: input.height,
          bytes: input.bytes,
          createdByUid: input.createdByUid,
          createdAt: input.createdAt,
        })
        .returning();
      return toRow(row);
    },
    async get(id) {
      const [row] = await db.select().from(attachment).where(eq(attachment.id, id)).limit(1);
      return row ? toRow(row) : null;
    },
    async usage(chatId) {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${attachment.size}), 0)::int` })
        .from(attachment)
        .where(eq(attachment.chatId, chatId));
      return { count: Number(row.count), bytes: Number(row.bytes) };
    },
    async deleteCreatedBefore(cutoff) {
      const rows = await db.delete(attachment).where(lt(attachment.createdAt, cutoff)).returning({ id: attachment.id });
      return rows.length;
    },
  };
}

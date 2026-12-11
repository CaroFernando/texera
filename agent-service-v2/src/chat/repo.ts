import { and, asc, count, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { PRIVATE_CHAT_TITLE, type AgentMeta, type ChatVisibility, type Part, type Reaction } from "@texera-v2/protocol";
import type { createDb } from "../db/client";
import { chat, chatMember, chatWorkflow, message, messageReaction } from "../db/schema";

/** Title already used in this workflow (case-insensitive). */
export class ChatConflict extends Error {
  constructor(message = "A chat with this title already exists in this workflow") {
    super(message);
    this.name = "ChatConflict";
  }
}

export interface ChatRow {
  id: string;
  wid: number;
  title: string;
  createdAt: Date;
  archivedAt: Date | null;
  /** "group" for shared channels; "private" for one person + the agent (spec 11). */
  visibility: ChatVisibility;
  /** The one human member of a private chat; null for group chats. */
  ownerUid: number | null;
  /** Private chats only: still the placeholder title; the agent names the chat after its first reply. */
  autoTitle: boolean;
}

/** Who shared a reply from a private chat into a group chat (spec 11). */
export interface SharedFrom {
  byUid: number;
  byName: string;
  agentName: string;
}

export interface MessageRow {
  id: string;
  chatId: string;
  clientMessageId: string | null;
  authorKind: "user" | "agent" | "system";
  authorUid: number | null;
  authorName: string | null;
  authorHandle: string | null;
  parts: Part[];
  threadRootId: string | null;
  anchorOperatorId: string | null;
  anchorLabel: string | null;
  alsoToChannel: boolean;
  context: { selection?: string[] } | null;
  /** Agent replies only. */
  agentMeta: AgentMeta | null;
  /** System messages that share a private-chat reply into a group chat. */
  shared: SharedFrom | null;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
}

export interface NewMessage {
  chatId: string;
  clientMessageId: string | null;
  authorKind: "user" | "agent" | "system";
  authorUid: number | null;
  authorName: string | null;
  authorHandle: string | null;
  parts: Part[];
  threadRootId: string | null;
  anchorOperatorId: string | null;
  anchorLabel: string | null;
  alsoToChannel: boolean;
  context: { selection?: string[] } | null;
  agentMeta?: AgentMeta | null;
  shared?: SharedFrom | null;
  createdAt: Date;
}

export interface ReplyStats {
  count: number;
  lastReplyAt: Date | null;
  /** Distinct reply authors, most recent first, at most 3. */
  authors: { uid: number | null; name: string }[];
}

export const MAX_REPLY_AUTHORS = 3;

/** Position of a message in the channel order (createdAt, then id). Paging goes strictly before it. */
export interface MessageCursor {
  createdAt: Date;
  id: string;
}

/** Channel order: oldest first by createdAt, ties broken by id. */
export function compareCursor(a: MessageCursor, b: MessageCursor): number {
  const byTime = a.createdAt.getTime() - b.createdAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface ChatRepo {
  /** Group chats of the workflow plus every private chat of `uid` on it, archived ones included (never anyone else's). */
  listChats(wid: number, uid: number): Promise<ChatRow[]>;
  /** Creates a group chat. Throws ChatConflict when a group chat of this workflow has the title. */
  createChat(wid: number, title: string, createdBy: number): Promise<ChatRow>;
  /** Creates a new private chat of `uid` on the workflow, titled PRIVATE_CHAT_TITLE with autoTitle set. */
  createPrivateChat(wid: number, uid: number): Promise<ChatRow>;
  /**
   * The most recently active non-archived private chat of `uid` on the workflow: ordered by the last message time,
   * then by creation time, newest first. Null when there is none.
   */
  latestPrivateChat(wid: number, uid: number): Promise<ChatRow | null>;
  /**
   * The latest private chat (see latestPrivateChat), or a new one when there is none. Atomic per user and workflow:
   * concurrent calls get the same chat.
   */
  openOrCreatePrivateChat(wid: number, uid: number): Promise<ChatRow>;
  getChat(id: string): Promise<ChatRow | null>;
  /**
   * Throws ChatConflict on a title clash (group chats only; private chat titles are not checked). `archivedAt: null`
   * un-archives. `autoTitle: false` clears the placeholder flag.
   */
  updateChat(id: string, patch: { title?: string; archivedAt?: Date | null; autoTitle?: boolean }): Promise<ChatRow>;
  /**
   * Sets the title and clears autoTitle, only while autoTitle is still true. Returns the updated row, or null when the
   * chat is unknown or already named.
   */
  setAutoTitleIfPending(id: string, title: string): Promise<ChatRow | null>;
  /** Replaces the parts (when given) and the agent metadata of an agent reply. */
  updateAgentMessage(id: string, patch: { parts?: Part[]; agentMeta: AgentMeta }): Promise<MessageRow>;
  /** Idempotent on (chatId, clientMessageId): returns the existing row with created=false. */
  insertMessage(input: NewMessage): Promise<{ message: MessageRow; created: boolean }>;
  getMessage(id: string): Promise<MessageRow | null>;
  /** Channel view: roots plus replies with alsoToChannel. Oldest first; `before` is exclusive. */
  listChannel(chatId: string, before: MessageCursor | undefined, limit: number): Promise<MessageRow[]>;
  /** Replies of a thread, oldest first. */
  listThread(rootId: string): Promise<MessageRow[]>;
  /** Comment threads on operators, oldest first. */
  listAnchoredRoots(chatId: string): Promise<MessageRow[]>;
  /** Non-deleted reply stats for the given roots. Roots without replies are absent from the map. */
  replyStats(rootIds: string[]): Promise<Map<string, ReplyStats>>;
  editMessage(id: string, parts: Part[], at: Date): Promise<MessageRow>;
  softDelete(id: string, at: Date): Promise<MessageRow>;
  /** Toggles the user's reaction; returns true when it is now on. */
  toggleReaction(messageId: string, uid: number, emoji: string): Promise<boolean>;
  /** Reactions grouped by emoji (first-seen order); messages without reactions are absent. */
  reactions(messageIds: string[]): Promise<Map<string, Reaction[]>>;
  /** Moves the user's read marker forward (never backwards). */
  markRead(chatId: string, uid: number, at: Date): Promise<void>;
  /** Channel messages by other users after the read marker; without a marker, all of them. */
  unreadCount(chatId: string, uid: number): Promise<number>;
  lastMessageAt(chatId: string): Promise<Date | null>;
}

const isChannel = (m: { threadRootId: string | null; alsoToChannel: boolean }) =>
  m.threadRootId === null || m.alsoToChannel;

/** Groups reactions by message and emoji, keeping first-seen order. */
export function groupReactions(rows: { messageId: string; uid: number; emoji: string }[]): Map<string, Reaction[]> {
  const out = new Map<string, Reaction[]>();
  for (const row of rows) {
    const list = out.get(row.messageId) ?? [];
    const entry = list.find(r => r.emoji === row.emoji);
    if (entry) entry.uids.push(row.uid);
    else list.push({ emoji: row.emoji, uids: [row.uid] });
    out.set(row.messageId, list);
  }
  return out;
}

/** Computes reply stats from replies already sorted newest first. */
export function summarizeReplies(replies: { uid: number | null; name: string | null; createdAt: Date }[]): ReplyStats {
  const authors: ReplyStats["authors"] = [];
  for (const r of replies) {
    if (authors.length >= MAX_REPLY_AUTHORS) break;
    const name = r.name ?? "";
    if (!authors.some(a => a.uid === r.uid && a.name === name)) authors.push({ uid: r.uid, name });
  }
  return { count: replies.length, lastReplyAt: replies[0]?.createdAt ?? null, authors };
}

type Db = ReturnType<typeof createDb>["db"];

function toChatRow(row: {
  id: string;
  wid: number;
  title: string;
  createdAt: Date;
  archivedAt: Date | null;
  visibility: string;
  ownerUid: number | null;
  autoTitle: boolean;
}): ChatRow {
  return {
    id: row.id,
    wid: row.wid,
    title: row.title,
    createdAt: row.createdAt,
    archivedAt: row.archivedAt,
    visibility: row.visibility as ChatVisibility,
    ownerUid: row.ownerUid,
    autoTitle: row.autoTitle,
  };
}

function toMessageRow(row: typeof message.$inferSelect): MessageRow {
  return {
    id: row.id,
    chatId: row.chatId,
    clientMessageId: row.clientMessageId,
    authorKind: row.authorKind as MessageRow["authorKind"],
    authorUid: row.authorUid,
    authorName: row.authorName,
    authorHandle: row.authorHandle,
    parts: row.parts as Part[],
    threadRootId: row.threadRootId,
    anchorOperatorId: row.anchorOperatorId,
    anchorLabel: row.anchorLabel,
    alsoToChannel: row.alsoToChannel,
    context: (row.context as MessageRow["context"]) ?? null,
    agentMeta: (row.agentMeta as AgentMeta | null) ?? null,
    shared: (row.shared as SharedFrom | null) ?? null,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    deletedAt: row.deletedAt,
  };
}

/** Columns of a chat row as ChatRow reads them. */
const chatColumns = {
  id: chat.id,
  wid: chatWorkflow.wid,
  title: chat.title,
  createdAt: chat.createdAt,
  archivedAt: chat.archivedAt,
  visibility: chat.visibility,
  ownerUid: chat.ownerUid,
  autoTitle: chat.autoTitle,
};

export function createDrizzleChatRepo(db: Db): ChatRepo {
  async function getChat(id: string): Promise<ChatRow | null> {
    const [row] = await db
      .select(chatColumns)
      .from(chat)
      .innerJoin(chatWorkflow, eq(chatWorkflow.chatId, chat.id))
      .where(eq(chat.id, id))
      .limit(1);
    return row ? toChatRow(row) : null;
  }

  /** Group chats of one workflow with this title; the title lock serializes creates per workflow. */
  async function findByTitle(tx: Pick<Db, "select">, wid: number, title: string, exceptId?: string) {
    const rows = await tx
      .select({ id: chat.id })
      .from(chat)
      .innerJoin(chatWorkflow, eq(chatWorkflow.chatId, chat.id))
      .where(
        and(
          eq(chatWorkflow.wid, wid),
          eq(chat.visibility, "group"),
          sql`lower(${chat.title}) = lower(${title})`,
          exceptId ? ne(chat.id, exceptId) : undefined,
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async function lockWorkflow(tx: Pick<Db, "execute">, wid: number) {
    await tx.execute(sql`select pg_advisory_xact_lock(${wid}::int, hashtext('chat-title'))`);
  }

  async function countUnread(chatId: string, uid: number, after: Date | null): Promise<number> {
    const [row] = await db
      .select({ n: count() })
      .from(message)
      .where(
        and(
          eq(message.chatId, chatId),
          or(isNull(message.threadRootId), eq(message.alsoToChannel, true)),
          isNull(message.deletedAt),
          or(isNull(message.authorUid), ne(message.authorUid, uid)),
          after ? gt(message.createdAt, after) : undefined,
        ),
      );
    return row?.n ?? 0;
  }

  /** Time of the newest channel message of a chat (roots and also-to-channel replies). */
  async function lastChannelAt(chatId: string): Promise<Date | null> {
    const [row] = await db
      .select({ createdAt: message.createdAt })
      .from(message)
      .where(and(eq(message.chatId, chatId), or(isNull(message.threadRootId), eq(message.alsoToChannel, true))))
      .orderBy(desc(message.createdAt))
      .limit(1);
    return row?.createdAt ?? null;
  }

  async function insertPrivateChat(tx: Pick<Db, "insert">, wid: number, uid: number): Promise<ChatRow> {
    const [row] = await tx
      .insert(chat)
      .values({
        title: PRIVATE_CHAT_TITLE,
        createdBy: uid,
        visibility: "private",
        ownerUid: uid,
        // A lookup key only: it is no longer unique and no query reads it. Owner and workflow are filtered on directly.
        privateKey: `${wid}:${uid}`,
        autoTitle: true,
      })
      .returning();
    await tx.insert(chatWorkflow).values({ chatId: row.id, wid });
    return toChatRow({ ...row, wid });
  }

  /** The most active non-archived private chat of uid on wid, in one query (newest message first, then newest). */
  async function queryLatestPrivateChat(ex: Pick<Db, "select">, wid: number, uid: number): Promise<ChatRow | null> {
    const [row] = await ex
      .select({ ...chatColumns, lastAt: sql<Date | null>`max(${message.createdAt})` })
      .from(chat)
      .innerJoin(chatWorkflow, eq(chatWorkflow.chatId, chat.id))
      .leftJoin(
        message,
        and(eq(message.chatId, chat.id), or(isNull(message.threadRootId), eq(message.alsoToChannel, true))),
      )
      .where(
        and(eq(chatWorkflow.wid, wid), eq(chat.visibility, "private"), eq(chat.ownerUid, uid), isNull(chat.archivedAt)),
      )
      .groupBy(
        chat.id,
        chatWorkflow.wid,
        chat.title,
        chat.createdAt,
        chat.archivedAt,
        chat.visibility,
        chat.ownerUid,
        chat.autoTitle,
      )
      .orderBy(sql`max(${message.createdAt}) desc nulls last`, desc(chat.createdAt))
      .limit(1);
    return row ? toChatRow(row) : null;
  }

  return {
    async listChats(wid, uid) {
      const rows = await db
        .select(chatColumns)
        .from(chat)
        .innerJoin(chatWorkflow, eq(chatWorkflow.chatId, chat.id))
        .where(
          and(
            eq(chatWorkflow.wid, wid),
            or(eq(chat.visibility, "group"), and(eq(chat.visibility, "private"), eq(chat.ownerUid, uid))),
          ),
        )
        .orderBy(asc(chat.createdAt));
      return rows.map(toChatRow);
    },

    async createChat(wid, title, createdBy) {
      return db.transaction(async tx => {
        await lockWorkflow(tx, wid);
        if (await findByTitle(tx, wid, title)) throw new ChatConflict();
        const [row] = await tx.insert(chat).values({ title, createdBy }).returning();
        await tx.insert(chatWorkflow).values({ chatId: row.id, wid });
        return toChatRow({ ...row, wid });
      });
    },

    async createPrivateChat(wid, uid) {
      return db.transaction(tx => insertPrivateChat(tx, wid, uid));
    },

    async latestPrivateChat(wid, uid) {
      return queryLatestPrivateChat(db, wid, uid);
    },

    async openOrCreatePrivateChat(wid, uid) {
      return db.transaction(async tx => {
        // Concurrent default opens of the same user on the same workflow (double click, two tabs) queue on this lock,
        // so the later one finds the chat the earlier one created.
        await tx.execute(sql`select pg_advisory_xact_lock(${wid}::int, hashtext(${`private-chat:${uid}`}))`);
        return (await queryLatestPrivateChat(tx, wid, uid)) ?? insertPrivateChat(tx, wid, uid);
      });
    },

    getChat,

    async updateChat(id, patch) {
      await db.transaction(async tx => {
        const current = await getChat(id);
        if (!current) throw new Error(`chat ${id} not found`);
        // Titles are unique among group chats only, so a private chat's title is not checked.
        if (patch.title !== undefined && current.visibility === "group") {
          await lockWorkflow(tx, current.wid);
          if (await findByTitle(tx, current.wid, patch.title, id)) throw new ChatConflict();
        }
        const set: Partial<typeof chat.$inferInsert> = {};
        if (patch.title !== undefined) set.title = patch.title;
        if (patch.archivedAt !== undefined) set.archivedAt = patch.archivedAt;
        if (patch.autoTitle !== undefined) set.autoTitle = patch.autoTitle;
        if (Object.keys(set).length > 0) await tx.update(chat).set(set).where(eq(chat.id, id));
      });
      // Read after the commit: getChat uses its own connection, so inside the transaction it saw the old row.
      const updated = await getChat(id);
      if (!updated) throw new Error(`chat ${id} not found`);
      return updated;
    },

    async setAutoTitleIfPending(id, title) {
      const updated = await db
        .update(chat)
        .set({ title, autoTitle: false })
        .where(and(eq(chat.id, id), eq(chat.autoTitle, true)))
        .returning({ id: chat.id });
      if (updated.length === 0) return null;
      return getChat(id);
    },

    async insertMessage(input) {
      const inserted = await db
        .insert(message)
        .values({
          chatId: input.chatId,
          clientMessageId: input.clientMessageId,
          authorKind: input.authorKind,
          authorUid: input.authorUid,
          authorName: input.authorName,
          authorHandle: input.authorHandle,
          parts: input.parts,
          threadRootId: input.threadRootId,
          anchorOperatorId: input.anchorOperatorId,
          anchorLabel: input.anchorLabel,
          alsoToChannel: input.alsoToChannel,
          context: input.context,
          agentMeta: input.agentMeta ?? null,
          shared: input.shared ?? null,
          createdAt: input.createdAt,
        })
        .onConflictDoNothing({ target: [message.chatId, message.clientMessageId] })
        .returning();
      if (inserted.length > 0) return { message: toMessageRow(inserted[0]), created: true };
      if (input.clientMessageId === null) throw new Error("insert of a message without clientMessageId was skipped");
      const [existing] = await db
        .select()
        .from(message)
        .where(and(eq(message.chatId, input.chatId), eq(message.clientMessageId, input.clientMessageId)))
        .limit(1);
      if (!existing) throw new Error("message conflict without an existing row");
      return { message: toMessageRow(existing), created: false };
    },

    async updateAgentMessage(id, patch) {
      const set: Partial<typeof message.$inferInsert> = { agentMeta: patch.agentMeta };
      if (patch.parts !== undefined) set.parts = patch.parts;
      const [row] = await db.update(message).set(set).where(eq(message.id, id)).returning();
      if (!row) throw new Error(`message ${id} not found`);
      return toMessageRow(row);
    },

    async getMessage(id) {
      const [row] = await db.select().from(message).where(eq(message.id, id)).limit(1);
      return row ? toMessageRow(row) : null;
    },

    async listChannel(chatId, before, limit) {
      const rows = await db
        .select()
        .from(message)
        .where(
          and(
            eq(message.chatId, chatId),
            or(isNull(message.threadRootId), eq(message.alsoToChannel, true)),
            before
              ? or(
                  lt(message.createdAt, before.createdAt),
                  and(eq(message.createdAt, before.createdAt), lt(message.id, before.id)),
                )
              : undefined,
          ),
        )
        .orderBy(desc(message.createdAt), desc(message.id))
        .limit(limit);
      return rows.map(toMessageRow).reverse();
    },

    async listThread(rootId) {
      const rows = await db
        .select()
        .from(message)
        .where(eq(message.threadRootId, rootId))
        .orderBy(asc(message.createdAt));
      return rows.map(toMessageRow);
    },

    async listAnchoredRoots(chatId) {
      const rows = await db
        .select()
        .from(message)
        .where(
          and(eq(message.chatId, chatId), isNull(message.threadRootId), sql`${message.anchorOperatorId} is not null`),
        )
        .orderBy(asc(message.createdAt));
      return rows.map(toMessageRow);
    },

    async replyStats(rootIds) {
      const out = new Map<string, ReplyStats>();
      if (rootIds.length === 0) return out;
      const rows = await db
        .select({
          rootId: message.threadRootId,
          uid: message.authorUid,
          name: message.authorName,
          createdAt: message.createdAt,
        })
        .from(message)
        .where(and(inArray(message.threadRootId, rootIds), isNull(message.deletedAt)))
        .orderBy(desc(message.createdAt));
      const grouped = new Map<string, typeof rows>();
      for (const r of rows) {
        if (r.rootId === null) continue;
        const list = grouped.get(r.rootId) ?? [];
        list.push(r);
        grouped.set(r.rootId, list);
      }
      for (const [rootId, list] of grouped) out.set(rootId, summarizeReplies(list));
      return out;
    },

    async editMessage(id, parts, at) {
      const [row] = await db.update(message).set({ parts, editedAt: at }).where(eq(message.id, id)).returning();
      return toMessageRow(row);
    },

    async softDelete(id, at) {
      const [row] = await db.update(message).set({ parts: [], deletedAt: at }).where(eq(message.id, id)).returning();
      return toMessageRow(row);
    },

    async toggleReaction(messageId, uid, emoji) {
      return db.transaction(async tx => {
        const removed = await tx
          .delete(messageReaction)
          .where(
            and(
              eq(messageReaction.messageId, messageId),
              eq(messageReaction.uid, uid),
              eq(messageReaction.emoji, emoji),
            ),
          )
          .returning({ uid: messageReaction.uid });
        if (removed.length > 0) return false;
        await tx.insert(messageReaction).values({ messageId, uid, emoji }).onConflictDoNothing();
        return true;
      });
    },

    async reactions(messageIds) {
      if (messageIds.length === 0) return new Map();
      const rows = await db
        .select({ messageId: messageReaction.messageId, uid: messageReaction.uid, emoji: messageReaction.emoji })
        .from(messageReaction)
        .where(inArray(messageReaction.messageId, messageIds))
        .orderBy(asc(messageReaction.createdAt));
      return groupReactions(rows);
    },

    async markRead(chatId, uid, at) {
      await db
        .insert(chatMember)
        .values({ chatId, uid, lastReadAt: at })
        .onConflictDoUpdate({
          target: [chatMember.chatId, chatMember.uid],
          set: { lastReadAt: sql`greatest(${chatMember.lastReadAt}, excluded.last_read_at)` },
        });
    },

    async unreadCount(chatId, uid) {
      const [member] = await db
        .select({ lastReadAt: chatMember.lastReadAt })
        .from(chatMember)
        .where(and(eq(chatMember.chatId, chatId), eq(chatMember.uid, uid)))
        .limit(1);
      return countUnread(chatId, uid, member?.lastReadAt ?? null);
    },

    lastMessageAt: lastChannelAt,
  };
}

/** In-memory repo with the same semantics as the Postgres one. For tests only. */
export function createMemoryChatRepo(clock: () => Date = () => new Date()): ChatRepo {
  const chats: (ChatRow & { createdBy: number; privateKey: string | null })[] = [];
  const messages: MessageRow[] = [];
  const reactionRows: { messageId: string; uid: number; emoji: string }[] = [];
  const members = new Map<string, Date>(); // `${chatId}:${uid}` -> lastReadAt

  const sameTitle = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  /** Titles are unique among group chats of a workflow only. */
  const groupTitleTaken = (wid: number, title: string, exceptId?: string) =>
    chats.some(c => c.id !== exceptId && c.wid === wid && c.visibility === "group" && sameTitle(c.title, title));
  const isChannelRow = (m: MessageRow) => isChannel(m) && m.deletedAt === null;
  const byTime = <T extends { createdAt: Date }>(a: T, b: T) => a.createdAt.getTime() - b.createdAt.getTime();
  const toChat = ({ createdBy: _createdBy, privateKey: _privateKey, ...row }: (typeof chats)[number]): ChatRow => ({
    ...row,
  });
  const cloneMsg = (m: MessageRow): MessageRow => structuredClone(m);

  function nextId() {
    return crypto.randomUUID();
  }

  function insertPrivate(wid: number, uid: number) {
    const row = {
      id: nextId(),
      wid,
      title: PRIVATE_CHAT_TITLE,
      createdAt: clock(),
      archivedAt: null,
      createdBy: uid,
      visibility: "private" as const,
      ownerUid: uid,
      privateKey: `${wid}:${uid}`,
      autoTitle: true,
    };
    chats.push(row);
    return row;
  }

  /** Newest-activity private chat of uid on wid (ties: newest created); synchronous. */
  function latestPrivate(wid: number, uid: number): ChatRow | null {
    const mine = chats
      .filter(c => c.wid === wid && c.visibility === "private" && c.ownerUid === uid && c.archivedAt === null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    if (mine.length === 0) return null;
    const lastOf = (chatId: string) => {
      const times = messages.filter(m => m.chatId === chatId && isChannel(m)).map(m => m.createdAt.getTime());
      return times.length > 0 ? Math.max(...times) : -Infinity;
    };
    // Strict comparison keeps the first (newest created) of equally active chats.
    return toChat(mine.reduce((a, b) => (lastOf(b.id) > lastOf(a.id) ? b : a)));
  }

  return {
    async listChats(wid, uid) {
      return chats
        .filter(c => c.wid === wid && (c.visibility === "group" || c.ownerUid === uid))
        .sort(byTime)
        .map(toChat);
    },

    async createChat(wid, title, createdBy) {
      if (groupTitleTaken(wid, title)) throw new ChatConflict();
      const row = {
        id: nextId(),
        wid,
        title,
        createdAt: clock(),
        archivedAt: null,
        createdBy,
        visibility: "group" as const,
        ownerUid: null,
        privateKey: null,
        autoTitle: false,
      };
      chats.push(row);
      return toChat(row);
    },

    async createPrivateChat(wid, uid) {
      return toChat(insertPrivate(wid, uid));
    },

    async latestPrivateChat(wid, uid) {
      return latestPrivate(wid, uid);
    },

    async openOrCreatePrivateChat(wid, uid) {
      // No await between the read and the insert, so concurrent calls cannot interleave here.
      const existing = latestPrivate(wid, uid);
      return existing ?? toChat(insertPrivate(wid, uid));
    },

    async getChat(id) {
      const row = chats.find(c => c.id === id);
      return row ? toChat(row) : null;
    },

    async updateChat(id, patch) {
      const row = chats.find(c => c.id === id);
      if (!row) throw new Error(`chat ${id} not found`);
      if (patch.title !== undefined && row.visibility === "group" && groupTitleTaken(row.wid, patch.title, id)) {
        throw new ChatConflict();
      }
      if (patch.title !== undefined) row.title = patch.title;
      if (patch.archivedAt !== undefined) row.archivedAt = patch.archivedAt;
      if (patch.autoTitle !== undefined) row.autoTitle = patch.autoTitle;
      return toChat(row);
    },

    async setAutoTitleIfPending(id, title) {
      const row = chats.find(c => c.id === id);
      if (!row || !row.autoTitle) return null;
      row.title = title;
      row.autoTitle = false;
      return toChat(row);
    },

    async insertMessage(input) {
      if (input.clientMessageId !== null) {
        const existing = messages.find(m => m.chatId === input.chatId && m.clientMessageId === input.clientMessageId);
        if (existing) return { message: cloneMsg(existing), created: false };
      }
      const row: MessageRow = {
        ...input,
        agentMeta: input.agentMeta ?? null,
        shared: input.shared ?? null,
        id: nextId(),
        editedAt: null,
        deletedAt: null,
      };
      messages.push(row);
      return { message: cloneMsg(row), created: true };
    },

    async updateAgentMessage(id, patch) {
      const row = messages.find(m => m.id === id);
      if (!row) throw new Error(`message ${id} not found`);
      if (patch.parts !== undefined) row.parts = structuredClone(patch.parts);
      row.agentMeta = structuredClone(patch.agentMeta);
      return cloneMsg(row);
    },

    async getMessage(id) {
      const row = messages.find(m => m.id === id);
      return row ? cloneMsg(row) : null;
    },

    async listChannel(chatId, before, limit) {
      const rows = messages
        .filter(m => m.chatId === chatId && isChannel(m) && (before === undefined || compareCursor(m, before) < 0))
        .sort(compareCursor);
      return rows.slice(Math.max(0, rows.length - limit)).map(cloneMsg);
    },

    async listThread(rootId) {
      return messages
        .filter(m => m.threadRootId === rootId)
        .sort(byTime)
        .map(cloneMsg);
    },

    async listAnchoredRoots(chatId) {
      return messages
        .filter(m => m.chatId === chatId && m.threadRootId === null && m.anchorOperatorId !== null)
        .sort(byTime)
        .map(cloneMsg);
    },

    async replyStats(rootIds) {
      const out = new Map<string, ReplyStats>();
      for (const rootId of new Set(rootIds)) {
        const replies = messages
          .filter(m => m.threadRootId === rootId && m.deletedAt === null)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        if (replies.length > 0) {
          out.set(
            rootId,
            summarizeReplies(replies.map(r => ({ uid: r.authorUid, name: r.authorName, createdAt: r.createdAt }))),
          );
        }
      }
      return out;
    },

    async editMessage(id, parts, at) {
      const row = messages.find(m => m.id === id);
      if (!row) throw new Error(`message ${id} not found`);
      row.parts = structuredClone(parts);
      row.editedAt = at;
      return cloneMsg(row);
    },

    async softDelete(id, at) {
      const row = messages.find(m => m.id === id);
      if (!row) throw new Error(`message ${id} not found`);
      row.parts = [];
      row.deletedAt = at;
      return cloneMsg(row);
    },

    async toggleReaction(messageId, uid, emoji) {
      const idx = reactionRows.findIndex(r => r.messageId === messageId && r.uid === uid && r.emoji === emoji);
      if (idx >= 0) {
        reactionRows.splice(idx, 1);
        return false;
      }
      reactionRows.push({ messageId, uid, emoji });
      return true;
    },

    async reactions(messageIds) {
      const wanted = new Set(messageIds);
      return groupReactions(reactionRows.filter(r => wanted.has(r.messageId)));
    },

    async markRead(chatId, uid, at) {
      const key = `${chatId}:${uid}`;
      const current = members.get(key);
      if (!current || at > current) members.set(key, at);
    },

    async unreadCount(chatId, uid) {
      const after = members.get(`${chatId}:${uid}`) ?? null;
      return messages.filter(
        m =>
          m.chatId === chatId &&
          isChannelRow(m) &&
          (m.authorUid === null || m.authorUid !== uid) &&
          (after === null || m.createdAt > after),
      ).length;
    },

    async lastMessageAt(chatId) {
      const rows = messages.filter(m => m.chatId === chatId && isChannel(m)).sort(byTime);
      return rows.length > 0 ? rows[rows.length - 1].createdAt : null;
    },
  };
}

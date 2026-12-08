import { and, desc, eq, notInArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { FollowUp, FollowUpStatus } from "@texera-v2/protocol";
import type { createDb } from "../db/client";
import { followUp } from "../db/schema";

type Db = ReturnType<typeof createDb>["db"];

/** Finished follow-ups kept in a chat's list next to the pending ones. */
export const FINISHED_LIST_LIMIT = 10;

/** A follow-up as stored: the DTO plus the source turn, which the DTO leaves out. */
export interface NewFollowUp {
  chatId: string;
  wid: number;
  threadRootId: string | null;
  messageId: string | null;
  sourceTurnId: string | null;
  note: string;
  /** ISO time. */
  dueAt: string;
  requestedBy: { uid: number; name: string };
  agent: { handle: string; name: string };
  /** ISO time. */
  createdAt: string;
}

export interface FollowUpPatch {
  status: FollowUpStatus;
  detail?: string | null;
  turnId?: string | null;
}

export interface FollowUpRepo {
  /** Inserts a pending follow-up with a new id. */
  insert(input: NewFollowUp): Promise<FollowUp>;
  get(id: string): Promise<FollowUp | null>;
  /** All pending follow-ups of the chat, plus the 10 most recent finished ones; newest first. */
  listForChat(chatId: string): Promise<FollowUp[]>;
  countPending(chatId: string): Promise<number>;
  /**
   * Moves a pending follow-up to `patch.status` (with detail / turn id when given) and bumps updatedAt. Conditional:
   * only a pending row is changed. Resolves with the updated row, or null when the row is unknown or already decided.
   */
  update(id: string, patch: FollowUpPatch): Promise<FollowUp | null>;
  /** Every pending follow-up across chats (used on startup). */
  listPending(): Promise<FollowUp[]>;
  /**
   * Cancels the pending follow-ups of a chat with `detail`, except the ids in `exceptIds`; resolves with the rows it
   * changed.
   */
  cancelPendingForChat(chatId: string, detail: string, exceptIds?: string[]): Promise<FollowUp[]>;
}

type Row = typeof followUp.$inferSelect;

/** Row → DTO. Dates are ISO strings; the source turn id stays in the repo. */
export function toFollowUp(row: Row): FollowUp {
  return {
    id: row.id,
    chatId: row.chatId,
    wid: row.wid,
    threadRootId: row.threadRootId,
    messageId: row.messageId,
    note: row.note,
    dueAt: row.dueAt.toISOString(),
    status: row.status as FollowUpStatus,
    requestedBy: { uid: row.requestedByUid, name: row.requestedByName },
    agent: { handle: row.agentHandle, name: row.agentName },
    detail: row.detail,
    turnId: row.turnId,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Pending first, then the finished ones; each group newest first. Used by both repos. */
function pickForChat(rows: FollowUp[]): FollowUp[] {
  const byNewest = (a: FollowUp, b: FollowUp) => b.createdAt.localeCompare(a.createdAt);
  const pending = rows.filter(r => r.status === "pending").sort(byNewest);
  const finished = rows
    .filter(r => r.status !== "pending")
    .sort(byNewest)
    .slice(0, FINISHED_LIST_LIMIT);
  return [...pending, ...finished];
}

/** In-memory repo for tests and single-process use. Same semantics as the Drizzle repo. */
export function createMemoryFollowUpRepo(): FollowUpRepo {
  const rows = new Map<string, FollowUp>();
  const copy = <T>(v: T): T => structuredClone(v);
  const inChat = (chatId: string) => [...rows.values()].filter(r => r.chatId === chatId);

  function apply(id: string, patch: FollowUpPatch): FollowUp {
    const row = rows.get(id);
    if (!row) throw new Error(`follow-up ${id} not found`);
    row.status = patch.status;
    if (patch.detail !== undefined) row.detail = patch.detail;
    if (patch.turnId !== undefined) row.turnId = patch.turnId;
    return copy(row);
  }

  return {
    async insert(input) {
      const row: FollowUp = {
        id: randomUUID(),
        chatId: input.chatId,
        wid: input.wid,
        threadRootId: input.threadRootId,
        messageId: input.messageId,
        note: input.note,
        dueAt: input.dueAt,
        status: "pending",
        requestedBy: { ...input.requestedBy },
        agent: { ...input.agent },
        detail: null,
        turnId: null,
        createdAt: input.createdAt,
      };
      rows.set(row.id, row);
      return copy(row);
    },

    async get(id) {
      const row = rows.get(id);
      return row ? copy(row) : null;
    },

    async listForChat(chatId) {
      return copy(pickForChat(inChat(chatId)));
    },

    async countPending(chatId) {
      return inChat(chatId).filter(r => r.status === "pending").length;
    },

    async update(id, patch) {
      const row = rows.get(id);
      if (!row || row.status !== "pending") return null;
      return apply(id, patch);
    },

    async listPending() {
      return copy([...rows.values()].filter(r => r.status === "pending"));
    },

    async cancelPendingForChat(chatId, detail, exceptIds = []) {
      const changed = inChat(chatId).filter(r => r.status === "pending" && !exceptIds.includes(r.id));
      return copy(changed.map(r => apply(r.id, { status: "cancelled", detail })));
    },
  };
}

/** Drizzle repo over the follow_up table (migration 0008). */
export function createDrizzleFollowUpRepo(db: Db): FollowUpRepo {
  async function setPending(id: string, values: Partial<typeof followUp.$inferInsert>): Promise<FollowUp | null> {
    const [row] = await db
      .update(followUp)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(followUp.id, id), eq(followUp.status, "pending")))
      .returning();
    return row ? toFollowUp(row) : null;
  }

  return {
    async insert(input) {
      const [row] = await db
        .insert(followUp)
        .values({
          chatId: input.chatId,
          wid: input.wid,
          threadRootId: input.threadRootId,
          messageId: input.messageId,
          sourceTurnId: input.sourceTurnId,
          note: input.note,
          dueAt: new Date(input.dueAt),
          status: "pending",
          requestedByUid: input.requestedBy.uid,
          requestedByName: input.requestedBy.name,
          agentHandle: input.agent.handle,
          agentName: input.agent.name,
          createdAt: new Date(input.createdAt),
        })
        .returning();
      return toFollowUp(row);
    },

    async get(id) {
      const [row] = await db.select().from(followUp).where(eq(followUp.id, id)).limit(1);
      return row ? toFollowUp(row) : null;
    },

    async listForChat(chatId) {
      const rows = await db.select().from(followUp).where(eq(followUp.chatId, chatId));
      return pickForChat(rows.map(toFollowUp));
    },

    async countPending(chatId) {
      const rows = await db
        .select({ id: followUp.id })
        .from(followUp)
        .where(and(eq(followUp.chatId, chatId), eq(followUp.status, "pending")));
      return rows.length;
    },

    async update(id, patch) {
      const values: Partial<typeof followUp.$inferInsert> = { status: patch.status };
      if (patch.detail !== undefined) values.detail = patch.detail;
      if (patch.turnId !== undefined) values.turnId = patch.turnId;
      return setPending(id, values);
    },

    async listPending() {
      const rows = await db
        .select()
        .from(followUp)
        .where(eq(followUp.status, "pending"))
        .orderBy(desc(followUp.createdAt));
      return rows.map(toFollowUp);
    },

    async cancelPendingForChat(chatId, detail, exceptIds = []) {
      const rows = await db
        .update(followUp)
        .set({ status: "cancelled", detail, updatedAt: new Date() })
        .where(
          and(
            eq(followUp.chatId, chatId),
            eq(followUp.status, "pending"),
            exceptIds.length > 0 ? notInArray(followUp.id, exceptIds) : undefined,
          ),
        )
        .returning();
      return rows.map(toFollowUp);
    },
  };
}

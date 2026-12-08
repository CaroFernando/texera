import { and, desc, eq, inArray } from "drizzle-orm";
import type { createDb } from "../db/client";
import { agentLastSeen, agentTurn, chatSummary } from "../db/schema";
import type { SummaryState } from "./context";

export interface TurnRow {
  id: string;
  chatId: string;
  wid: number;
  agentHandle: string;
  triggerMessageId: string | null;
  replyMessageId: string | null;
  invokedByUid: number;
  status: string;
  model: string;
  usage: unknown;
  error: string | null;
  createdAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
}

export interface NewTurn {
  chatId: string;
  wid: number;
  agentHandle: string;
  triggerMessageId: string | null;
  invokedByUid: number;
  status: string;
  model: string;
}

export interface TurnPatch {
  status?: string;
  replyMessageId?: string;
  usage?: unknown;
  error?: string | null;
  startedAt?: Date;
  endedAt?: Date;
}

/** Persistence for agent turns, chat summaries and the "last change seen" marker (spec 04). */
export interface AgentStore {
  /** Returns the new turn id. */
  insertTurn(turn: NewTurn): Promise<string>;
  updateTurn(id: string, patch: TurnPatch): Promise<void>;
  getTurn(id: string): Promise<TurnRow | null>;
  getSummary(chatId: string): Promise<SummaryState | null>;
  /** Appends a summary; the newest one wins. */
  putSummary(chatId: string, summary: SummaryState): Promise<void>;
  /** The newest change_event id the agent has seen in this chat, 0 when none. */
  getLastSeen(chatId: string, agentHandle: string): Promise<number>;
  /**
   * Marks every active turn failed with `error` (startup sweep); returns the turns as they were before.
   * Assumes a single agent-service process: a second process would fail turns that are still running there.
   */
  failActive(error: string, at: Date): Promise<TurnRow[]>;
  setLastSeen(chatId: string, agentHandle: string, changeId: number): Promise<void>;
}

/** Turn statuses that mean the turn is still running or waiting. */
export const ACTIVE_TURN_STATUSES = ["queued", "thinking", "working", "streaming"];

type Db = ReturnType<typeof createDb>["db"];

export function createDrizzleAgentStore(db: Db): AgentStore {
  return {
    async insertTurn(turn) {
      const [row] = await db
        .insert(agentTurn)
        .values({
          chatId: turn.chatId,
          wid: turn.wid,
          agentHandle: turn.agentHandle,
          triggerMessageId: turn.triggerMessageId,
          invokedByUid: turn.invokedByUid,
          status: turn.status,
          model: turn.model,
        })
        .returning({ id: agentTurn.id });
      return row.id;
    },

    async updateTurn(id, patch) {
      const set: Partial<typeof agentTurn.$inferInsert> = {};
      if (patch.status !== undefined) set.status = patch.status;
      if (patch.replyMessageId !== undefined) set.replyMessageId = patch.replyMessageId;
      if (patch.usage !== undefined) set.usage = patch.usage;
      if (patch.error !== undefined) set.error = patch.error;
      if (patch.startedAt !== undefined) set.startedAt = patch.startedAt;
      if (patch.endedAt !== undefined) set.endedAt = patch.endedAt;
      if (Object.keys(set).length > 0) await db.update(agentTurn).set(set).where(eq(agentTurn.id, id));
    },

    async getTurn(id) {
      const [row] = await db.select().from(agentTurn).where(eq(agentTurn.id, id)).limit(1);
      return row ?? null;
    },

    async failActive(error, at) {
      const rows = await db.select().from(agentTurn).where(inArray(agentTurn.status, ACTIVE_TURN_STATUSES));
      if (rows.length > 0) {
        await db
          .update(agentTurn)
          .set({ status: "failed", error, endedAt: at })
          .where(
            inArray(
              agentTurn.id,
              rows.map(r => r.id),
            ),
          );
      }
      return rows;
    },

    async getSummary(chatId) {
      const [row] = await db
        .select()
        .from(chatSummary)
        .where(eq(chatSummary.chatId, chatId))
        .orderBy(desc(chatSummary.createdAt))
        .limit(1);
      if (!row) return null;
      return {
        text: row.text,
        coversThroughId: row.coversThroughId,
        coversThroughCreatedAt: row.coversThroughCreatedAt,
      };
    },

    async putSummary(chatId, summary) {
      await db.insert(chatSummary).values({
        chatId,
        text: summary.text,
        coversThroughId: summary.coversThroughId,
        coversThroughCreatedAt: summary.coversThroughCreatedAt,
      });
    },

    async getLastSeen(chatId, agentHandle) {
      const [row] = await db
        .select({ id: agentLastSeen.lastChangeEventId })
        .from(agentLastSeen)
        .where(and(eq(agentLastSeen.chatId, chatId), eq(agentLastSeen.agentHandle, agentHandle)))
        .limit(1);
      return row?.id ?? 0;
    },

    async setLastSeen(chatId, agentHandle, changeId) {
      await db
        .insert(agentLastSeen)
        .values({ chatId, agentHandle, lastChangeEventId: changeId })
        .onConflictDoUpdate({
          target: [agentLastSeen.chatId, agentLastSeen.agentHandle],
          set: { lastChangeEventId: changeId },
        });
    },
  };
}

/** In-memory store with the same semantics. For tests only. */
export function createMemoryAgentStore(clock: () => Date = () => new Date()): AgentStore {
  const turns = new Map<string, TurnRow>();
  const summaries: { chatId: string; summary: SummaryState; createdAt: number }[] = [];
  const lastSeen = new Map<string, number>();
  let seq = 0;

  return {
    async insertTurn(turn) {
      const id = crypto.randomUUID();
      turns.set(id, {
        id,
        ...turn,
        replyMessageId: null,
        usage: null,
        error: null,
        createdAt: clock(),
        startedAt: null,
        endedAt: null,
      });
      return id;
    },

    async updateTurn(id, patch) {
      const row = turns.get(id);
      if (!row) throw new Error(`turn ${id} not found`);
      Object.assign(row, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
    },

    async getTurn(id) {
      const row = turns.get(id);
      return row ? { ...row } : null;
    },

    async failActive(error, at) {
      const active = [...turns.values()].filter(t => ACTIVE_TURN_STATUSES.includes(t.status));
      for (const row of active) Object.assign(row, { status: "failed", error, endedAt: at });
      return active.map(r => ({ ...r }));
    },

    async getSummary(chatId) {
      const rows = summaries.filter(s => s.chatId === chatId).sort((a, b) => b.createdAt - a.createdAt);
      return rows[0] ? { ...rows[0].summary } : null;
    },

    async putSummary(chatId, summary) {
      summaries.push({ chatId, summary: { ...summary }, createdAt: ++seq });
    },

    async getLastSeen(chatId, agentHandle) {
      return lastSeen.get(`${chatId}:${agentHandle}`) ?? 0;
    },

    async setLastSeen(chatId, agentHandle, changeId) {
      lastSeen.set(`${chatId}:${agentHandle}`, changeId);
    },
  };
}

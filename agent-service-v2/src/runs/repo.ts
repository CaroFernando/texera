import { and, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { AgentRun, AgentRunStatus, LogicalPlan, RunOperatorSummary } from "@texera-v2/protocol";
import type { createDb } from "../db/client";
import { agentRun } from "../db/schema";

type Db = ReturnType<typeof createDb>["db"];

/** Truncated result rows of one operator, as the sync endpoint returned them. */
export interface StoredRunResult {
  resultMode: string | null;
  rows: Record<string, unknown>[];
  totalRowCount: number | null;
  truncated: boolean;
}

/** An agent run with the server-only fields the DTO leaves out. */
export interface RunRecord extends AgentRun {
  threadRootId: string | null;
  logicalPlan: LogicalPlan;
  results: Record<string, StoredRunResult> | null;
}

export interface NewRun {
  wid: number;
  chatId: string;
  messageId: string | null;
  threadRootId: string | null;
  turnId: string;
  agent: { handle: string; name: string };
  requestedBy: { uid: number; name: string };
  reason: string;
  cuid: number;
  targetOperatorIds: string[];
  logicalPlan: LogicalPlan;
  status: AgentRunStatus;
  createdAt: Date;
}

export interface RunPatch {
  status?: AgentRunStatus;
  /** Set at approval: the plan of the workflow as it is then. */
  logicalPlan?: LogicalPlan;
  targetOperatorIds?: string[];
  cuid?: number;
  messageId?: string | null;
  operators?: Record<string, RunOperatorSummary>;
  errors?: string[];
  results?: Record<string, StoredRunResult> | null;
  decidedBy?: { uid: number; name: string } | null;
  startedAt?: Date | null;
  endedAt?: Date | null;
}

export interface RunRepo {
  /** Inserts a run and gives it the next number of its workflow. */
  insertRun(input: NewRun): Promise<RunRecord>;
  getRun(id: string): Promise<RunRecord | null>;
  updateRun(id: string, patch: RunPatch): Promise<RunRecord>;
  /**
   * Sets `patch` (with status `to`) only while the run is still in status `from`. Atomic: returns null when the
   * run has already left `from`, so two decisions on one run cannot both win.
   */
  transitionStatus(id: string, from: AgentRunStatus, to: AgentRunStatus, patch: RunPatch): Promise<RunRecord | null>;
  /** The 20 newest runs of a workflow, newest first. */
  listForWid(wid: number): Promise<RunRecord[]>;
  /** Runs of one agent turn, any status. */
  countForTurn(turnId: string): Promise<number>;
  /** Runs in any of the statuses, across workflows (used on startup). */
  listByStatus(statuses: AgentRunStatus[]): Promise<RunRecord[]>;
  /** Clears the stored results of runs that ended before `cutoff`; returns how many runs were cleared. */
  clearResultsEndedBefore(cutoff: Date): Promise<number>;
}

const LIST_LIMIT = 20;

function toRecord(row: typeof agentRun.$inferSelect): RunRecord {
  return {
    id: row.id,
    wid: row.wid,
    chatId: row.chatId,
    messageId: row.messageId,
    turnId: row.turnId,
    number: row.number,
    agent: { handle: row.agentHandle, name: row.agentName },
    requestedBy: { uid: row.requestedByUid, name: row.requestedByName },
    reason: row.reason,
    cuid: row.cuid,
    targetOperatorIds: row.targetOperatorIds as string[],
    status: row.status as AgentRunStatus,
    operators: row.operators as Record<string, RunOperatorSummary>,
    errors: row.errors as string[],
    decidedBy:
      row.decidedByUid !== null && row.decidedByName !== null
        ? { uid: row.decidedByUid, name: row.decidedByName }
        : null,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    threadRootId: row.threadRootId,
    logicalPlan: row.logicalPlan as LogicalPlan,
    results: (row.results as Record<string, StoredRunResult> | null) ?? null,
  };
}

/** In-memory repo for tests and single-process use. Same semantics as the Drizzle repo. */
export function createMemoryRunRepo(): RunRepo {
  const runs = new Map<string, RunRecord>();
  let seq = 0;
  const copy = <T>(v: T): T => structuredClone(v);
  async function updateRunImpl(id: string, patch: RunPatch): Promise<RunRecord> {
    const r = runs.get(id);
    if (!r) throw new Error(`run ${id} not found`);
    if (patch.status !== undefined) r.status = patch.status;
    if (patch.logicalPlan !== undefined) r.logicalPlan = copy(patch.logicalPlan);
    if (patch.targetOperatorIds !== undefined) r.targetOperatorIds = [...patch.targetOperatorIds];
    if (patch.cuid !== undefined) r.cuid = patch.cuid;
    if (patch.messageId !== undefined) r.messageId = patch.messageId;
    if (patch.operators !== undefined) r.operators = copy(patch.operators);
    if (patch.errors !== undefined) r.errors = [...patch.errors];
    if (patch.results !== undefined) r.results = patch.results ? copy(patch.results) : null;
    if (patch.decidedBy !== undefined) r.decidedBy = patch.decidedBy ? { ...patch.decidedBy } : null;
    if (patch.startedAt !== undefined) r.startedAt = patch.startedAt ? patch.startedAt.toISOString() : null;
    if (patch.endedAt !== undefined) r.endedAt = patch.endedAt ? patch.endedAt.toISOString() : null;
    return copy(r);
  }
  const forWid = (wid: number) => [...runs.values()].filter(r => r.wid === wid);

  return {
    async insertRun(input) {
      const number = forWid(input.wid).reduce((m, r) => Math.max(m, r.number), 0) + 1;
      seq++;
      const record: RunRecord = {
        id: `30000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        wid: input.wid,
        chatId: input.chatId,
        messageId: input.messageId,
        turnId: input.turnId,
        number,
        agent: { ...input.agent },
        requestedBy: { ...input.requestedBy },
        reason: input.reason,
        cuid: input.cuid,
        targetOperatorIds: [...input.targetOperatorIds],
        status: input.status,
        operators: {},
        errors: [],
        decidedBy: null,
        createdAt: input.createdAt.toISOString(),
        startedAt: null,
        endedAt: null,
        threadRootId: input.threadRootId,
        logicalPlan: copy(input.logicalPlan),
        results: null,
      };
      runs.set(record.id, record);
      return copy(record);
    },

    async getRun(id) {
      const r = runs.get(id);
      return r ? copy(r) : null;
    },

    async transitionStatus(id, from, to, patch) {
      const r = runs.get(id);
      if (!r || r.status !== from) return null;
      return updateRunImpl(id, { ...patch, status: to });
    },

    updateRun: updateRunImpl,

    async listForWid(wid) {
      return copy(
        forWid(wid)
          .sort((a, b) => b.number - a.number)
          .slice(0, LIST_LIMIT),
      );
    },

    async countForTurn(turnId) {
      return [...runs.values()].filter(r => r.turnId === turnId).length;
    },

    async listByStatus(statuses) {
      return copy([...runs.values()].filter(r => statuses.includes(r.status)));
    },

    async clearResultsEndedBefore(cutoff) {
      let cleared = 0;
      for (const r of runs.values()) {
        if (r.results === null || r.endedAt === null || new Date(r.endedAt) >= cutoff) continue;
        r.results = null;
        cleared++;
      }
      return cleared;
    },
  };
}

/** Drizzle repo over the agent_run table (migration 0005). */
export function createDrizzleRunRepo(db: Db): RunRepo {
  return {
    async insertRun(input) {
      return db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${input.wid}::int, hashtext('agent-run-number'))`);
        const [{ next }] = await tx
          .select({ next: sql<number>`coalesce(max(${agentRun.number}), 0) + 1` })
          .from(agentRun)
          .where(eq(agentRun.wid, input.wid));
        const [row] = await tx
          .insert(agentRun)
          .values({
            wid: input.wid,
            number: Number(next),
            chatId: input.chatId,
            messageId: input.messageId,
            threadRootId: input.threadRootId,
            turnId: input.turnId,
            agentHandle: input.agent.handle,
            agentName: input.agent.name,
            requestedByUid: input.requestedBy.uid,
            requestedByName: input.requestedBy.name,
            reason: input.reason,
            cuid: input.cuid,
            targetOperatorIds: input.targetOperatorIds,
            logicalPlan: input.logicalPlan,
            status: input.status,
            createdAt: input.createdAt,
          })
          .returning();
        return toRecord(row);
      });
    },

    async getRun(id) {
      const [row] = await db.select().from(agentRun).where(eq(agentRun.id, id)).limit(1);
      return row ? toRecord(row) : null;
    },

    async updateRun(id, patch) {
      const set: Partial<typeof agentRun.$inferInsert> = {};
      if (patch.status !== undefined) set.status = patch.status;
      if (patch.logicalPlan !== undefined) set.logicalPlan = patch.logicalPlan;
      if (patch.targetOperatorIds !== undefined) set.targetOperatorIds = patch.targetOperatorIds;
      if (patch.cuid !== undefined) set.cuid = patch.cuid;
      if (patch.messageId !== undefined) set.messageId = patch.messageId;
      if (patch.operators !== undefined) set.operators = patch.operators;
      if (patch.errors !== undefined) set.errors = patch.errors;
      if (patch.results !== undefined) set.results = patch.results;
      if (patch.decidedBy !== undefined) {
        set.decidedByUid = patch.decidedBy?.uid ?? null;
        set.decidedByName = patch.decidedBy?.name ?? null;
      }
      if (patch.startedAt !== undefined) set.startedAt = patch.startedAt;
      if (patch.endedAt !== undefined) set.endedAt = patch.endedAt;
      const [row] = await db.update(agentRun).set(set).where(eq(agentRun.id, id)).returning();
      if (!row) throw new Error(`run ${id} not found`);
      return toRecord(row);
    },

    async transitionStatus(id, from, to, patch) {
      const set: Partial<typeof agentRun.$inferInsert> = { status: to };
      if (patch.logicalPlan !== undefined) set.logicalPlan = patch.logicalPlan;
      if (patch.targetOperatorIds !== undefined) set.targetOperatorIds = patch.targetOperatorIds;
      if (patch.cuid !== undefined) set.cuid = patch.cuid;
      if (patch.decidedBy !== undefined) {
        set.decidedByUid = patch.decidedBy?.uid ?? null;
        set.decidedByName = patch.decidedBy?.name ?? null;
      }
      if (patch.endedAt !== undefined) set.endedAt = patch.endedAt;
      const [row] = await db
        .update(agentRun)
        .set(set)
        .where(and(eq(agentRun.id, id), eq(agentRun.status, from)))
        .returning();
      return row ? toRecord(row) : null;
    },

    async listForWid(wid) {
      const rows = await db
        .select()
        .from(agentRun)
        .where(eq(agentRun.wid, wid))
        .orderBy(desc(agentRun.number))
        .limit(LIST_LIMIT);
      return rows.map(toRecord);
    },

    async countForTurn(turnId) {
      const [{ n }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(agentRun)
        .where(eq(agentRun.turnId, turnId));
      return Number(n);
    },

    async clearResultsEndedBefore(cutoff) {
      const rows = await db
        .update(agentRun)
        .set({ results: null })
        .where(and(lt(agentRun.endedAt, cutoff), isNotNull(agentRun.results)))
        .returning({ id: agentRun.id });
      return rows.length;
    },

    async listByStatus(statuses) {
      if (statuses.length === 0) return [];
      const rows = await db
        .select()
        .from(agentRun)
        .where(and(inArray(agentRun.status, statuses)));
      return rows.map(toRecord);
    },
  };
}

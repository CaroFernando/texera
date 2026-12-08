import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import {
  type Annotation,
  type AutonomySettings,
  type Command,
  type Lock,
  GROUP_ORIGIN,
  type Proposal,
  type ProposalOrigin,
  type ProposalStatus,
  type WorkflowContent,
} from "@texera-v2/protocol";
import type { createDb } from "../db/client";
import { annotation, operatorLock, proposal, workflowAgentSettings } from "../db/schema";

type Db = ReturnType<typeof createDb>["db"];
type AnnotationStatus = Annotation["status"];

/** Holder of an operator lock: a running turn, or a pending proposal. */
export interface LockHolder {
  kind: "turn" | "proposal";
  id: string;
  agentName: string;
}

export type LockAcquire = { ok: true } | { ok: false; operatorId: string; heldBy: LockHolder };

/** A proposal with the server-only fields the protocol DTO leaves out. */
export interface ProposalRecord extends Proposal {
  draftContent: WorkflowContent | null;
  revertCommands: Command[] | null;
  appliedRevisions: Record<string, string> | null;
}

export interface NewProposal {
  wid: number;
  chatId: string;
  messageId: string | null;
  turnId: string;
  agent: { handle: string; name: string };
  requestedBy: { uid: number; name: string };
  title: string;
  commands: Command[];
  baseRevisions: Record<string, string>;
  draftContent: WorkflowContent | null;
  mode: "propose" | "auto";
  status: ProposalStatus;
  /** Group or private chat (spec 11). */
  origin: ProposalOrigin;
  createdAt: Date;
}

export interface ProposalPatch {
  status?: ProposalStatus;
  conflicts?: Proposal["conflicts"];
  decidedBy?: Proposal["decidedBy"];
  decidedAt?: Date | null;
  revertCommands?: Command[] | null;
  appliedRevisions?: Record<string, string> | null;
}

export interface NewAnnotation {
  wid: number;
  operatorId: string;
  kind: Annotation["kind"];
  text: string;
  author: Annotation["author"];
  proposalId: string | null;
  chatId: string | null;
  messageId: string | null;
  status: AnnotationStatus;
  createdAt: Date;
}

export interface ProposalRepo {
  /** Inserts a proposal and gives it the next number of its workflow. */
  insertProposal(input: NewProposal): Promise<ProposalRecord>;
  getProposal(id: string): Promise<ProposalRecord | null>;
  updateProposal(id: string, patch: ProposalPatch): Promise<ProposalRecord>;
  /** Pending proposals plus the 20 most recent decided ones, newest first. */
  listForWid(wid: number): Promise<ProposalRecord[]>;
  /** Pending proposals of one workflow, oldest first. */
  listPending(wid: number): Promise<ProposalRecord[]>;

  /** Unexpired locks of a workflow. */
  listLocks(wid: number, now: Date): Promise<Lock[]>;
  /**
   * Locks every operator for `holder` atomically. Fails (locks nothing) when an operator has an unexpired lock
   * held by someone else. Expired locks are overwritten. Locks the holder already has are renewed.
   */
  acquireLocks(
    wid: number,
    operatorIds: string[],
    holder: LockHolder,
    expiresAt: Date,
    now: Date,
  ): Promise<LockAcquire>;
  /** Moves every lock of `fromHolderId` to `to` with a new expiry. Returns the moved locks. */
  moveLocks(wid: number, fromHolderId: string, to: LockHolder, expiresAt: Date, now: Date): Promise<Lock[]>;
  /** Sets a new expiry on every lock of the holder. */
  renewLocks(wid: number, holderId: string, expiresAt: Date, now: Date): Promise<Lock[]>;
  /** Removes every lock of the holder; returns the operator ids that were unlocked. */
  releaseLocks(wid: number, holderId: string): Promise<string[]>;
  /** Removes one operator's lock (break lock); returns the removed lock or null. */
  releaseOperator(wid: number, operatorId: string): Promise<Lock | null>;
  /** Holders (proposal ids) that own at least one lock expired before `now`. */
  expiredHolders(now: Date): Promise<{ wid: number; holderId: string }[]>;
  /** Deletes turn locks that expired before `now`; returns what was removed. */
  deleteExpiredTurnLocks(now: Date): Promise<{ wid: number; operatorId: string }[]>;

  insertAnnotation(input: NewAnnotation): Promise<Annotation>;
  getAnnotation(id: string): Promise<Annotation | null>;
  updateAnnotation(id: string, patch: { status: AnnotationStatus }): Promise<Annotation>;
  /** Annotations of a workflow with one of the given statuses, oldest first. */
  listAnnotations(wid: number, statuses: AnnotationStatus[]): Promise<Annotation[]>;
  /** Sets the status of the proposal's annotations that have one of `from` statuses. */
  moveProposalAnnotations(proposalId: string, from: AnnotationStatus[], to: AnnotationStatus): Promise<Annotation[]>;

  /** Stored settings, or null when the workflow never had any. */
  getSettings(wid: number): Promise<AutonomySettings | null>;
  putSettings(wid: number, settings: AutonomySettings, byUid: number, at: Date): Promise<void>;
}

const LOCK_KEY = (wid: number, operatorId: string) => `${wid}\u0000${operatorId}`;
const DECIDED_WINDOW = 20;

function sortNewestFirst(rows: ProposalRecord[]): ProposalRecord[] {
  return [...rows].sort((a, b) => b.number - a.number);
}

/** Pending plus the newest decided proposals, newest first. */
function visibleOf(rows: ProposalRecord[]): ProposalRecord[] {
  const pending = rows.filter(p => p.status === "pending");
  const decided = sortNewestFirst(rows.filter(p => p.status !== "pending")).slice(0, DECIDED_WINDOW);
  return sortNewestFirst([...pending, ...decided]);
}

/** In-memory repo for tests and single-process demos. Same semantics as the Drizzle repo. */
export function createMemoryProposalRepo(): ProposalRepo {
  const proposals = new Map<string, ProposalRecord>();
  const locks = new Map<string, Lock>();
  const annotations = new Map<string, Annotation>();
  const settings = new Map<number, AutonomySettings>();
  let seq = 0;

  const copy = <T>(v: T): T => structuredClone(v);
  const isLive = (l: Lock, now: Date) => new Date(l.expiresAt).getTime() > now.getTime();
  const holderOf = (l: Lock) => ({ kind: l.holder.kind, id: l.holder.id, agentName: l.holder.agentName });

  const sameHolder = (a: LockHolder, l: Lock) => l.holder.kind === a.kind && l.holder.id === a.id;

  const allLocks = (wid: number) => [...locks.values()].filter(l => l.wid === wid);

  const byWid = (wid: number) => [...proposals.values()].filter(p => p.wid === wid);

  const repo: ProposalRepo = {
    async insertProposal(input) {
      const number = byWid(input.wid).reduce((m, p) => Math.max(m, p.number), 0) + 1;
      seq++;
      const record: ProposalRecord = {
        id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        wid: input.wid,
        chatId: input.chatId,
        messageId: input.messageId,
        turnId: input.turnId,
        agent: { ...input.agent },
        requestedBy: { ...input.requestedBy },
        title: input.title,
        commands: copy(input.commands),
        baseRevisions: { ...input.baseRevisions },
        draftContent: input.draftContent ? copy(input.draftContent) : null,
        revertCommands: null,
        appliedRevisions: null,
        status: input.status,
        mode: input.mode,
        origin: copy(input.origin),
        conflicts: [],
        decidedBy: null,
        decidedAt: null,
        createdAt: input.createdAt.toISOString(),
        number,
      };
      proposals.set(record.id, record);
      return copy(record);
    },

    async getProposal(id) {
      const p = proposals.get(id);
      return p ? copy(p) : null;
    },

    async updateProposal(id, patch) {
      const p = proposals.get(id);
      if (!p) throw new Error(`proposal ${id} not found`);
      if (patch.status !== undefined) p.status = patch.status;
      if (patch.conflicts !== undefined) p.conflicts = copy(patch.conflicts);
      if (patch.decidedBy !== undefined) p.decidedBy = patch.decidedBy ? { ...patch.decidedBy } : null;
      if (patch.decidedAt !== undefined) p.decidedAt = patch.decidedAt ? patch.decidedAt.toISOString() : null;
      if (patch.revertCommands !== undefined)
        p.revertCommands = patch.revertCommands ? copy(patch.revertCommands) : null;
      if (patch.appliedRevisions !== undefined)
        p.appliedRevisions = patch.appliedRevisions ? { ...patch.appliedRevisions } : null;
      return copy(p);
    },

    async listForWid(wid) {
      return copy(visibleOf(byWid(wid)));
    },

    async listPending(wid) {
      return copy(
        byWid(wid)
          .filter(p => p.status === "pending")
          .sort((a, b) => a.number - b.number),
      );
    },

    async listLocks(wid, now) {
      return copy(allLocks(wid).filter(l => isLive(l, now)));
    },

    async acquireLocks(wid, operatorIds, holder, expiresAt, now) {
      for (const operatorId of operatorIds) {
        const existing = locks.get(LOCK_KEY(wid, operatorId));
        if (existing && isLive(existing, now) && !sameHolder(holder, existing)) {
          return { ok: false, operatorId, heldBy: holderOf(existing) };
        }
      }
      for (const operatorId of operatorIds) {
        locks.set(LOCK_KEY(wid, operatorId), {
          wid,
          operatorId,
          holder: { ...holder },
          acquiredAt: now.toISOString(),
          expiresAt: expiresAt.toISOString(),
        });
      }
      return { ok: true };
    },

    async moveLocks(wid, fromHolderId, to, expiresAt, now) {
      const moved: Lock[] = [];
      for (const l of allLocks(wid)) {
        if (l.holder.id !== fromHolderId) continue;
        l.holder = { ...to };
        l.acquiredAt = now.toISOString();
        l.expiresAt = expiresAt.toISOString();
        moved.push(copy(l));
      }
      return moved;
    },

    async renewLocks(wid, holderId, expiresAt, now) {
      const renewed: Lock[] = [];
      for (const l of allLocks(wid)) {
        if (l.holder.id !== holderId) continue;
        l.expiresAt = expiresAt.toISOString();
        l.acquiredAt = now.toISOString();
        renewed.push(copy(l));
      }
      return renewed;
    },

    async releaseLocks(wid, holderId) {
      const released: string[] = [];
      for (const l of allLocks(wid)) {
        if (l.holder.id !== holderId) continue;
        locks.delete(LOCK_KEY(wid, l.operatorId));
        released.push(l.operatorId);
      }
      return released;
    },

    async releaseOperator(wid, operatorId) {
      const l = locks.get(LOCK_KEY(wid, operatorId));
      if (!l) return null;
      locks.delete(LOCK_KEY(wid, operatorId));
      return copy(l);
    },

    async deleteExpiredTurnLocks(now) {
      const removed: { wid: number; operatorId: string }[] = [];
      for (const [key, l] of locks) {
        if (l.holder.kind !== "turn" || isLive(l, now)) continue;
        locks.delete(key);
        removed.push({ wid: l.wid, operatorId: l.operatorId });
      }
      return removed;
    },

    async expiredHolders(now) {
      const out = new Map<string, { wid: number; holderId: string }>();
      for (const l of locks.values()) {
        if (l.holder.kind !== "proposal" || isLive(l, now)) continue;
        out.set(`${l.wid}:${l.holder.id}`, { wid: l.wid, holderId: l.holder.id });
      }
      return [...out.values()];
    },

    async insertAnnotation(input) {
      const a: Annotation = {
        id: `10000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
        wid: input.wid,
        operatorId: input.operatorId,
        kind: input.kind,
        text: input.text,
        author: copy(input.author),
        proposalId: input.proposalId,
        chatId: input.chatId,
        messageId: input.messageId,
        status: input.status,
        createdAt: input.createdAt.toISOString(),
      };
      annotations.set(a.id, a);
      return copy(a);
    },

    async getAnnotation(id) {
      const a = annotations.get(id);
      return a ? copy(a) : null;
    },

    async updateAnnotation(id, patch) {
      const a = annotations.get(id);
      if (!a) throw new Error(`annotation ${id} not found`);
      a.status = patch.status;
      return copy(a);
    },

    async listAnnotations(wid, statuses) {
      return copy(
        [...annotations.values()]
          .filter(a => a.wid === wid && statuses.includes(a.status))
          .sort((x, y) => x.createdAt.localeCompare(y.createdAt)),
      );
    },

    async moveProposalAnnotations(proposalId, from, to) {
      const moved: Annotation[] = [];
      for (const a of annotations.values()) {
        if (a.proposalId !== proposalId || !from.includes(a.status)) continue;
        a.status = to;
        moved.push(copy(a));
      }
      return moved;
    },

    async getSettings(wid) {
      const s = settings.get(wid);
      return s ? copy(s) : null;
    },

    async putSettings(wid, s) {
      settings.set(wid, copy(s));
    },
  };
  return repo;
}

/* ------------------------------------------------------------ Drizzle ------------------------------------------------------------ */

type ProposalRow = typeof proposal.$inferSelect;
type LockRow = typeof operatorLock.$inferSelect;
type AnnotationRow = typeof annotation.$inferSelect;

/** Maps a proposal row to the record. Exported for the tests of legacy rows. */
export function toProposal(row: ProposalRow): ProposalRecord {
  return {
    id: row.id,
    wid: row.wid,
    chatId: row.chatId,
    messageId: row.messageId,
    turnId: row.turnId,
    agent: { handle: row.agentHandle, name: row.agentName },
    requestedBy: { uid: row.requestedByUid, name: row.requestedByName },
    title: row.title,
    commands: row.commands as Command[],
    baseRevisions: row.baseRevisions as Record<string, string>,
    draftContent: (row.draftContent as WorkflowContent | null) ?? null,
    revertCommands: (row.revertCommands as Command[] | null) ?? null,
    appliedRevisions: (row.appliedRevisions as Record<string, string> | null) ?? null,
    status: row.status as ProposalStatus,
    mode: row.mode as "propose" | "auto",
    // Rows written before private chats have no origin: they are group proposals.
    origin: (row.origin as ProposalOrigin | null) ?? GROUP_ORIGIN,
    conflicts: row.conflicts as Proposal["conflicts"],
    decidedBy:
      row.decidedByUid !== null && row.decidedByName !== null
        ? { uid: row.decidedByUid, name: row.decidedByName }
        : null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    number: row.number,
  };
}

function toLock(row: LockRow): Lock {
  return {
    wid: row.wid,
    operatorId: row.operatorId,
    holder: { kind: row.holderKind as "turn" | "proposal", id: row.holderId, agentName: row.agentName },
    acquiredAt: row.acquiredAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

function toAnnotation(row: AnnotationRow): Annotation {
  return {
    id: row.id,
    wid: row.wid,
    operatorId: row.operatorId,
    kind: row.kind as Annotation["kind"],
    text: row.text,
    author: row.author as Annotation["author"],
    proposalId: row.proposalId,
    chatId: row.chatId,
    messageId: row.messageId,
    status: row.status as AnnotationStatus,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createDrizzleProposalRepo(db: Db): ProposalRepo {
  async function listRows(wid: number): Promise<ProposalRecord[]> {
    const rows = await db.select().from(proposal).where(eq(proposal.wid, wid)).orderBy(asc(proposal.number));
    return rows.map(toProposal);
  }

  return {
    async insertProposal(input) {
      return db.transaction(async tx => {
        // Serializes numbering per workflow.
        await tx.execute(sql`select pg_advisory_xact_lock(${input.wid}::int, hashtext('proposal-number'))`);
        const [{ next }] = await tx
          .select({ next: sql<number>`coalesce(max(${proposal.number}), 0) + 1` })
          .from(proposal)
          .where(eq(proposal.wid, input.wid));
        const [row] = await tx
          .insert(proposal)
          .values({
            wid: input.wid,
            number: Number(next),
            chatId: input.chatId,
            messageId: input.messageId,
            turnId: input.turnId,
            agentHandle: input.agent.handle,
            agentName: input.agent.name,
            requestedByUid: input.requestedBy.uid,
            requestedByName: input.requestedBy.name,
            title: input.title,
            commands: input.commands,
            baseRevisions: input.baseRevisions,
            draftContent: input.draftContent,
            mode: input.mode,
            status: input.status,
            origin: input.origin,
            createdAt: input.createdAt,
          })
          .returning();
        return toProposal(row);
      });
    },

    async getProposal(id) {
      const [row] = await db.select().from(proposal).where(eq(proposal.id, id)).limit(1);
      return row ? toProposal(row) : null;
    },

    async updateProposal(id, patch) {
      const set: Partial<typeof proposal.$inferInsert> = {};
      if (patch.status !== undefined) set.status = patch.status;
      if (patch.conflicts !== undefined) set.conflicts = patch.conflicts;
      if (patch.decidedBy !== undefined) {
        set.decidedByUid = patch.decidedBy?.uid ?? null;
        set.decidedByName = patch.decidedBy?.name ?? null;
      }
      if (patch.decidedAt !== undefined) set.decidedAt = patch.decidedAt;
      if (patch.revertCommands !== undefined) set.revertCommands = patch.revertCommands;
      if (patch.appliedRevisions !== undefined) set.appliedRevisions = patch.appliedRevisions;
      const [row] = await db.update(proposal).set(set).where(eq(proposal.id, id)).returning();
      if (!row) throw new Error(`proposal ${id} not found`);
      return toProposal(row);
    },

    async listForWid(wid) {
      const rows = await listRows(wid);
      return visibleOf(rows);
    },

    async listPending(wid) {
      const rows = await db
        .select()
        .from(proposal)
        .where(and(eq(proposal.wid, wid), eq(proposal.status, "pending")))
        .orderBy(asc(proposal.number));
      return rows.map(toProposal);
    },

    async listLocks(wid, now) {
      const rows = await db
        .select()
        .from(operatorLock)
        .where(and(eq(operatorLock.wid, wid), gt(operatorLock.expiresAt, now)));
      return rows.map(toLock);
    },

    async acquireLocks(wid, operatorIds, holder, expiresAt, now) {
      if (operatorIds.length === 0) return { ok: true };
      return db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${wid}::int, hashtext('operator-lock'))`);
        const rows = await tx
          .select()
          .from(operatorLock)
          .where(and(eq(operatorLock.wid, wid), inArray(operatorLock.operatorId, operatorIds)));
        for (const row of rows) {
          const sameHolder = row.holderKind === holder.kind && row.holderId === holder.id;
          if (row.expiresAt > now && !sameHolder) {
            return {
              ok: false as const,
              operatorId: row.operatorId,
              heldBy: { kind: row.holderKind as "turn" | "proposal", id: row.holderId, agentName: row.agentName },
            };
          }
        }
        await tx
          .delete(operatorLock)
          .where(and(eq(operatorLock.wid, wid), inArray(operatorLock.operatorId, operatorIds)));
        await tx.insert(operatorLock).values(
          operatorIds.map(operatorId => ({
            wid,
            operatorId,
            holderKind: holder.kind,
            holderId: holder.id,
            agentName: holder.agentName,
            acquiredAt: now,
            expiresAt,
          })),
        );
        return { ok: true as const };
      });
    },

    async moveLocks(wid, fromHolderId, to, expiresAt, now) {
      const rows = await db
        .update(operatorLock)
        .set({ holderKind: to.kind, holderId: to.id, agentName: to.agentName, acquiredAt: now, expiresAt })
        .where(and(eq(operatorLock.wid, wid), eq(operatorLock.holderId, fromHolderId)))
        .returning();
      return rows.map(toLock);
    },

    async renewLocks(wid, holderId, expiresAt, now) {
      const rows = await db
        .update(operatorLock)
        .set({ expiresAt, acquiredAt: now })
        .where(and(eq(operatorLock.wid, wid), eq(operatorLock.holderId, holderId)))
        .returning();
      return rows.map(toLock);
    },

    async releaseLocks(wid, holderId) {
      const rows = await db
        .delete(operatorLock)
        .where(and(eq(operatorLock.wid, wid), eq(operatorLock.holderId, holderId)))
        .returning({ operatorId: operatorLock.operatorId });
      return rows.map(r => r.operatorId);
    },

    async releaseOperator(wid, operatorId) {
      const [row] = await db
        .delete(operatorLock)
        .where(and(eq(operatorLock.wid, wid), eq(operatorLock.operatorId, operatorId)))
        .returning();
      return row ? toLock(row) : null;
    },

    async deleteExpiredTurnLocks(now) {
      return db
        .delete(operatorLock)
        .where(and(eq(operatorLock.holderKind, "turn"), lte(operatorLock.expiresAt, now)))
        .returning({ wid: operatorLock.wid, operatorId: operatorLock.operatorId });
    },

    async expiredHolders(now) {
      const rows = await db
        .selectDistinct({ wid: operatorLock.wid, holderId: operatorLock.holderId })
        .from(operatorLock)
        .where(and(eq(operatorLock.holderKind, "proposal"), lte(operatorLock.expiresAt, now)));
      return rows;
    },

    async insertAnnotation(input) {
      const [row] = await db
        .insert(annotation)
        .values({
          wid: input.wid,
          operatorId: input.operatorId,
          kind: input.kind,
          text: input.text,
          author: input.author,
          proposalId: input.proposalId,
          chatId: input.chatId,
          messageId: input.messageId,
          status: input.status,
          createdAt: input.createdAt,
        })
        .returning();
      return toAnnotation(row);
    },

    async getAnnotation(id) {
      const [row] = await db.select().from(annotation).where(eq(annotation.id, id)).limit(1);
      return row ? toAnnotation(row) : null;
    },

    async updateAnnotation(id, patch) {
      const [row] = await db.update(annotation).set({ status: patch.status }).where(eq(annotation.id, id)).returning();
      if (!row) throw new Error(`annotation ${id} not found`);
      return toAnnotation(row);
    },

    async listAnnotations(wid, statuses) {
      if (statuses.length === 0) return [];
      const rows = await db
        .select()
        .from(annotation)
        .where(and(eq(annotation.wid, wid), inArray(annotation.status, statuses)))
        .orderBy(asc(annotation.createdAt));
      return rows.map(toAnnotation);
    },

    async moveProposalAnnotations(proposalId, from, to) {
      if (from.length === 0) return [];
      const rows = await db
        .update(annotation)
        .set({ status: to })
        .where(and(eq(annotation.proposalId, proposalId), inArray(annotation.status, from)))
        .returning();
      return rows.map(toAnnotation);
    },

    async getSettings(wid) {
      const [row] = await db.select().from(workflowAgentSettings).where(eq(workflowAgentSettings.wid, wid)).limit(1);
      return row ? (row.settings as AutonomySettings) : null;
    },

    async putSettings(wid, s, byUid, at) {
      await db
        .insert(workflowAgentSettings)
        .values({ wid, settings: s, updatedByUid: byUid, updatedAt: at })
        .onConflictDoUpdate({
          target: workflowAgentSettings.wid,
          set: { settings: s, updatedByUid: byUid, updatedAt: at },
        });
    },
  };
}

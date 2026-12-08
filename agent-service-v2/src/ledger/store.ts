import { and, asc, desc, eq, gt } from "drizzle-orm";
import type { ChangeEventDto } from "@texera-v2/protocol";
import type { createDb } from "../db/client";
import { changeEvent } from "../db/schema";

type Db = ReturnType<typeof createDb>["db"];

export interface ChangeRow {
  wid: number;
  authorKind: "user" | "agent" | "system";
  authorUid: number | null;
  authorName: string | null;
  op: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredChange extends ChangeRow {
  id: number;
}

export interface ChangeStore {
  insert(row: ChangeRow): Promise<number>;
  updateAfter(id: number, after: unknown, at: Date): Promise<void>;
  latest(wid: number): Promise<StoredChange | null>;
  list(wid: number, sinceId: number, limit: number): Promise<ChangeEventDto[]>;
}

export function toDto(row: StoredChange): ChangeEventDto {
  return {
    id: row.id,
    wid: row.wid,
    authorKind: row.authorKind,
    authorUid: row.authorUid,
    authorName: row.authorName,
    op: row.op,
    entityId: row.entityId,
    before: row.before,
    after: row.after,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createDrizzleChangeStore(db: Db): ChangeStore {
  return {
    async insert(row) {
      const [inserted] = await db
        .insert(changeEvent)
        .values({
          wid: row.wid,
          authorKind: row.authorKind,
          authorUid: row.authorUid,
          authorName: row.authorName,
          op: row.op,
          entityId: row.entityId,
          before: row.before,
          after: row.after,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })
        .returning({ id: changeEvent.id });
      return inserted.id;
    },
    async updateAfter(id, after, at) {
      await db.update(changeEvent).set({ after, updatedAt: at }).where(eq(changeEvent.id, id));
    },
    async latest(wid) {
      const [row] = await db
        .select()
        .from(changeEvent)
        .where(eq(changeEvent.wid, wid))
        .orderBy(desc(changeEvent.id))
        .limit(1);
      return row ? (row as StoredChange) : null;
    },
    async list(wid, sinceId, limit) {
      const rows = await db
        .select()
        .from(changeEvent)
        .where(and(eq(changeEvent.wid, wid), gt(changeEvent.id, sinceId)))
        .orderBy(asc(changeEvent.id))
        .limit(limit);
      return rows.map(r => toDto(r as StoredChange));
    },
  };
}

export function createMemoryChangeStore(): ChangeStore & { rows: StoredChange[] } {
  const rows: StoredChange[] = [];
  let nextId = 1;
  return {
    rows,
    async insert(row) {
      const id = nextId++;
      rows.push({ ...row, id });
      return id;
    },
    async updateAfter(id, after, at) {
      const row = rows.find(r => r.id === id);
      if (row) {
        row.after = after;
        row.updatedAt = at;
      }
    },
    async latest(wid) {
      for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i].wid === wid) return { ...rows[i] };
      }
      return null;
    },
    async list(wid, sinceId, limit) {
      return rows
        .filter(r => r.wid === wid && r.id > sinceId)
        .slice(0, limit)
        .map(r => toDto({ ...r }));
    },
  };
}

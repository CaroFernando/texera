import { eq, sql } from "drizzle-orm";
import type { createDb } from "../db/client";
import { workflowDoc } from "../db/schema";

type Db = ReturnType<typeof createDb>["db"];

export interface StoredDoc {
  ystate: Uint8Array;
  contentHash: string;
}

/** Last Yjs state of each workflow room, with the hash of the content it was persisted as. */
export interface WorkflowDocStore {
  load(wid: number): Promise<StoredDoc | null>;
  save(wid: number, ystate: Uint8Array, contentHash: string): Promise<void>;
}

export function createDrizzleDocStore(db: Db): WorkflowDocStore {
  return {
    async load(wid) {
      const [row] = await db.select().from(workflowDoc).where(eq(workflowDoc.wid, wid)).limit(1);
      return row ? { ystate: row.ystate, contentHash: row.contentHash } : null;
    },
    async save(wid, ystate, contentHash) {
      await db
        .insert(workflowDoc)
        .values({ wid, ystate, contentHash })
        .onConflictDoUpdate({
          target: workflowDoc.wid,
          set: { ystate, contentHash, updatedAt: sql`now()` },
        });
    },
  };
}

export function createMemoryDocStore(): WorkflowDocStore & { rows: Map<number, StoredDoc> } {
  const rows = new Map<number, StoredDoc>();
  return {
    rows,
    async load(wid) {
      const row = rows.get(wid);
      return row ? { ystate: new Uint8Array(row.ystate), contentHash: row.contentHash } : null;
    },
    async save(wid, ystate, contentHash) {
      rows.set(wid, { ystate: new Uint8Array(ystate), contentHash });
    },
  };
}

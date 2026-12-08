import type { ChangeEventDto, WorkflowContent } from "@texera-v2/protocol";
import { diffWorkflows, type ChangeDraft } from "./diff";
import { toDto, type ChangeStore, type StoredChange } from "./store";

export interface ChangeAuthor {
  kind: "user" | "agent" | "system";
  uid?: number;
  name?: string;
}

export interface Ledger {
  /** Diffs two snapshots and stores one event per semantic change, merging rapid repeats by the same author. */
  record(wid: number, author: ChangeAuthor, before: WorkflowContent, after: WorkflowContent): Promise<ChangeEventDto[]>;
  /** Stores one event as-is, without coalescing (used for system events such as externalReload). */
  append(wid: number, author: ChangeAuthor, draft: ChangeDraft): Promise<ChangeEventDto>;
}

export function createLedger(store: ChangeStore, opts: { coalesceMs?: number; now?: () => number } = {}): Ledger {
  const coalesceMs = opts.coalesceMs ?? 5000;
  const now = opts.now ?? Date.now;

  const authorUid = (author: ChangeAuthor) => (author.kind === "system" ? null : (author.uid ?? null));

  async function appendRow(wid: number, author: ChangeAuthor, draft: ChangeDraft): Promise<ChangeEventDto> {
    const at = new Date(now());
    const row = {
      wid,
      authorKind: author.kind,
      authorUid: authorUid(author),
      authorName: author.name ?? null,
      op: draft.op,
      entityId: draft.entityId,
      before: draft.before,
      after: draft.after,
      createdAt: at,
      updatedAt: at,
    };
    const id = await store.insert(row);
    return toDto({ ...row, id });
  }

  return {
    async record(wid, author, before, after) {
      const results: ChangeEventDto[] = [];
      for (const draft of diffWorkflows(before, after)) {
        const latest: StoredChange | null = await store.latest(wid);
        const mergeable =
          latest !== null &&
          latest.authorKind === author.kind &&
          latest.authorUid === authorUid(author) &&
          latest.op === draft.op &&
          latest.entityId === draft.entityId &&
          now() - latest.updatedAt.getTime() <= coalesceMs;
        if (mergeable && latest) {
          const at = new Date(now());
          await store.updateAfter(latest.id, draft.after, at);
          results.push(toDto({ ...latest, after: draft.after, updatedAt: at }));
        } else {
          results.push(await appendRow(wid, author, draft));
        }
      }
      return results;
    },
    append(wid, author, draft) {
      return appendRow(wid, author, draft);
    },
  };
}

import type * as Y from "yjs";
import { getWorkflowMaps, removeLink, removeOperator, type OperatorLink } from "@texera-v2/protocol";
import { readWorkflowGraph } from "./use-workflow-graph";

export interface DeleteResult {
  operatorIds: string[];
  linkIds: string[];
  /** Requested ids that were kept because of a lock. */
  blocked: string[];
}

/**
 * A link may not be added or removed while either end is locked by an agent proposal.
 * `source` and `target` are operator ids.
 */
export function linkLockedBy(locked: ReadonlySet<string>, link: { source: string; target: string }): boolean {
  return locked.has(link.source) || locked.has(link.target);
}

/** Same check for a stored link (its ends are ports). */
export function linkEndsLocked(locked: ReadonlySet<string>, link: OperatorLink): boolean {
  return linkLockedBy(locked, { source: link.source.operatorID, target: link.target.operatorID });
}

/**
 * Deletes operators and links in one transaction. Removing an operator also removes every link
 * touching it (see removeOperator). Unknown ids are ignored.
 *
 * Locked operators (`locked`) are never removed, and neither is an operator with a link to a locked
 * operator, because that would remove the locked link. Links with a locked end are kept.
 */
export function deleteSelection(
  doc: Y.Doc,
  operatorIds: string[],
  linkIds: string[],
  origin: unknown,
  locked: ReadonlySet<string> = new Set(),
): DeleteResult {
  const m = getWorkflowMaps(doc);
  const links = readWorkflowGraph(doc).links;
  const result: DeleteResult = { operatorIds: [], linkIds: [], blocked: [] };
  doc.transact(() => {
    for (const id of operatorIds) {
      if (!m.operators.has(id)) continue;
      const incident = links.filter(l => l.source.operatorID === id || l.target.operatorID === id);
      if (locked.has(id) || incident.some(l => linkEndsLocked(locked, l))) {
        result.blocked.push(id);
        continue;
      }
      removeOperator(doc, id, origin);
      result.operatorIds.push(id);
    }
    for (const id of linkIds) {
      if (!m.links.has(id)) continue;
      const link = links.find(l => l.linkID === id);
      if (link && linkEndsLocked(locked, link)) {
        result.blocked.push(id);
        continue;
      }
      removeLink(doc, id, origin);
      result.linkIds.push(id);
    }
  }, origin);
  return result;
}

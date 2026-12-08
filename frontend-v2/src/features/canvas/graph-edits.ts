import type * as Y from "yjs";
import { getWorkflowMaps, removeLink, removeOperator } from "@texera-v2/protocol";

/**
 * Deletes operators and links in one transaction. Removing an operator also removes every link
 * touching it (see removeOperator). Unknown ids are ignored.
 */
export function deleteSelection(doc: Y.Doc, operatorIds: string[], linkIds: string[], origin: unknown): void {
  const m = getWorkflowMaps(doc);
  doc.transact(() => {
    for (const id of operatorIds) {
      if (m.operators.has(id)) removeOperator(doc, id, origin);
    }
    for (const id of linkIds) {
      if (m.links.has(id)) removeLink(doc, id, origin);
    }
  }, origin);
}

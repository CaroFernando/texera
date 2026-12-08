import { useCallback, useSyncExternalStore } from "react";
import type * as Y from "yjs";
import { fromYType, getWorkflowMaps, type OperatorLink, type OperatorPredicate, type Point } from "@texera-v2/protocol";

export interface WorkflowGraph {
  operators: OperatorPredicate[];
  links: OperatorLink[];
  positions: Record<string, Point>;
}

/** Plain snapshot of the operators, links and positions maps. */
export function readWorkflowGraph(doc: Y.Doc): WorkflowGraph {
  const m = getWorkflowMaps(doc);
  const positions: Record<string, Point> = {};
  for (const [id, p] of m.positions.entries()) positions[id] = { x: p.x, y: p.y };
  return {
    operators: [...m.operators.values()].map(v => fromYType<OperatorPredicate>(v)),
    links: [...m.links.values()].map(l => ({ ...l })),
    positions,
  };
}

interface DocEntry {
  /** Cached snapshot; null after a change until the next read. */
  graph: WorkflowGraph | null;
  listeners: Set<() => void>;
}

const entries = new WeakMap<Y.Doc, DocEntry>();

/** One observer per doc, shared by every hook instance reading it. */
function entryFor(doc: Y.Doc): DocEntry {
  let entry = entries.get(doc);
  if (!entry) {
    const created: DocEntry = { graph: null, listeners: new Set() };
    const m = getWorkflowMaps(doc);
    const handler = () => {
      created.graph = null;
      created.listeners.forEach(l => l());
    };
    [m.operators, m.links, m.positions].forEach(t => t.observeDeep(handler));
    entries.set(doc, created);
    entry = created;
  }
  return entry;
}

/**
 * Live, read-only view of the workflow in the Y.Doc. The snapshot object only changes when a
 * transaction touches the operators, links or positions maps.
 */
export function useWorkflowGraph(doc: Y.Doc): WorkflowGraph {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const entry = entryFor(doc);
      entry.listeners.add(onChange);
      return () => {
        entry.listeners.delete(onChange);
      };
    },
    [doc],
  );
  const getSnapshot = useCallback(() => {
    const entry = entryFor(doc);
    entry.graph ??= readWorkflowGraph(doc);
    return entry.graph;
  }, [doc]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

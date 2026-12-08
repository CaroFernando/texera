import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { getWorkflowMaps } from "@texera-v2/protocol";

export interface UndoState {
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * Operator ids a stack item touches: changed operators, and both endpoints of changed links.
 * Positions are left out on purpose (moving a locked operator is allowed).
 */
function touchedOperatorIds(
  m: ReturnType<typeof getWorkflowMaps>,
  changedParentTypes: Map<Y.AbstractType<unknown>, Y.YEvent<Y.AbstractType<unknown>>[]>,
): Set<string> {
  const ids = new Set<string>();
  const endpoints = (link: unknown) => {
    const l = link as { source?: { operatorID?: string }; target?: { operatorID?: string } } | undefined;
    for (const id of [l?.source?.operatorID, l?.target?.operatorID]) if (id) ids.add(id);
  };
  for (const events of changedParentTypes.values()) {
    for (const ev of events) {
      if (ev.target === m.operators) {
        for (const key of (ev as Y.YMapEvent<unknown>).keysChanged) ids.add(String(key));
      } else if (ev.target === m.links) {
        for (const key of (ev as Y.YMapEvent<unknown>).keysChanged) {
          // A deleted link is only known from its old value; added or updated ones from the current map.
          endpoints((ev as Y.YMapEvent<unknown>).changes.keys.get(String(key))?.oldValue);
          endpoints(m.links.get(String(key)));
        }
      } else {
        // Nested change inside an operator: walk up to the child of the operators map (its key is the id).
        let t: unknown = ev.target;
        while (t && (t as { _item?: unknown })._item) {
          const item = (t as { _item: { parent: unknown; parentSub: string | null } })._item;
          if (item.parent === m.operators) {
            if (item.parentSub) ids.add(item.parentSub);
            break;
          }
          t = item.parent;
        }
      }
    }
  }
  return ids;
}

/**
 * Local undo/redo over the workflow maps. Only transactions made with `origin` are tracked, so
 * edits from collaborators (other origins) are never undone here.
 *
 * `locked`: a step that touches a locked operator (or a link with a locked end) is skipped, not
 * applied; the step stays on the stack until its lock is released. Locks are cooperative, so this
 * only covers local undo/redo; the server still flags such edits as stale at accept time.
 */
export function useUndo(doc: Y.Doc, origin: object, locked: ReadonlySet<string> = new Set()): UndoState {
  const managerRef = useRef<Y.UndoManager | null>(null);
  const touchedRef = useRef(new WeakMap<object, Set<string>>());
  const [flags, setFlags] = useState({ canUndo: false, canRedo: false });

  useEffect(() => {
    const m = getWorkflowMaps(doc);
    const um = new Y.UndoManager([m.operators, m.links, m.positions, m.commentBoxes], {
      trackedOrigins: new Set([origin]),
    });
    const sync = () => setFlags({ canUndo: um.undoStack.length > 0, canRedo: um.redoStack.length > 0 });
    um.on("stack-item-added", e => {
      touchedRef.current.set(
        e.stackItem,
        touchedOperatorIds(
          m,
          e.changedParentTypes as Map<Y.AbstractType<unknown>, Y.YEvent<Y.AbstractType<unknown>>[]>,
        ),
      );
      sync();
    });
    um.on("stack-item-popped", sync);
    um.on("stack-item-updated", sync);
    um.on("stack-cleared", sync);
    managerRef.current = um;
    return () => {
      um.destroy();
      managerRef.current = null;
    };
  }, [doc, origin]);

  /** True when the next step stacked in `stack` would change a locked operator. */
  const stepIsLocked = useCallback(
    (stack: readonly object[]): boolean => {
      const top = stack[stack.length - 1];
      const touched = top ? touchedRef.current.get(top) : undefined;
      return !!touched && [...touched].some(id => locked.has(id));
    },
    [locked],
  );

  const undo = useCallback(() => {
    const um = managerRef.current;
    if (um && !stepIsLocked(um.undoStack)) um.undo();
  }, [stepIsLocked]);
  const redo = useCallback(() => {
    const um = managerRef.current;
    if (um && !stepIsLocked(um.redoStack)) um.redo();
  }, [stepIsLocked]);
  return { undo, redo, ...flags };
}

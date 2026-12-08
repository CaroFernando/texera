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
 * Local undo/redo over the workflow maps. Only transactions made with `origin` are tracked, so
 * edits from collaborators (other origins) are never undone here.
 */
export function useUndo(doc: Y.Doc, origin: object): UndoState {
  const managerRef = useRef<Y.UndoManager | null>(null);
  const [flags, setFlags] = useState({ canUndo: false, canRedo: false });

  useEffect(() => {
    const m = getWorkflowMaps(doc);
    const um = new Y.UndoManager([m.operators, m.links, m.positions, m.commentBoxes], {
      trackedOrigins: new Set([origin]),
    });
    const sync = () => setFlags({ canUndo: um.undoStack.length > 0, canRedo: um.redoStack.length > 0 });
    um.on("stack-item-added", sync);
    um.on("stack-item-popped", sync);
    um.on("stack-item-updated", sync);
    um.on("stack-cleared", sync);
    managerRef.current = um;
    return () => {
      um.destroy();
      managerRef.current = null;
    };
  }, [doc, origin]);

  const undo = useCallback(() => {
    managerRef.current?.undo();
  }, []);
  const redo = useCallback(() => {
    managerRef.current?.redo();
  }, []);
  return { undo, redo, ...flags };
}

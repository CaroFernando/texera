import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import * as Y from "yjs";
import { addLink, addOperator, patchOperatorProperties, type OperatorPredicate } from "@texera-v2/protocol";
import { useUndo } from "./use-undo";
import { useWorkflowGraph } from "./use-workflow-graph";

const local = { name: "local" };
const remote = { name: "remote" };

function op(id: string): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: "Filter",
    operatorVersion: "1",
    operatorProperties: {},
    inputPorts: [],
    outputPorts: [],
    showAdvanced: false,
  };
}

function setup() {
  const doc = new Y.Doc();
  const hook = renderHook(
    ({ d, o }: { d: Y.Doc; o: object }) => ({ undo: useUndo(d, o), graph: useWorkflowGraph(d) }),
    { initialProps: { d: doc, o: local } },
  );
  return { doc, ...hook };
}

describe("useUndo", () => {
  it("undoes a local edit and redoes it", () => {
    const { doc, result } = setup();
    act(() => addOperator(doc, op("a"), { x: 0, y: 0 }, local));
    expect(result.current.undo.canUndo).toBe(true);
    expect(result.current.undo.canRedo).toBe(false);

    act(() => result.current.undo.undo());
    expect(result.current.graph.operators).toEqual([]);
    expect(result.current.undo.canRedo).toBe(true);

    act(() => result.current.undo.redo());
    expect(result.current.graph.operators.map(o => o.operatorID)).toEqual(["a"]);
  });

  it("leaves remote-origin edits in place when undoing local ones", () => {
    const { doc, result } = setup();
    act(() => addOperator(doc, op("mine"), { x: 0, y: 0 }, local));
    act(() => addOperator(doc, op("theirs"), { x: 5, y: 5 }, remote));

    act(() => result.current.undo.undo());
    expect(result.current.graph.operators.map(o => o.operatorID)).toEqual(["theirs"]);
  });

  it("reports nothing to undo when there are no local edits", () => {
    const { doc, result } = setup();
    act(() => addOperator(doc, op("theirs"), { x: 0, y: 0 }, remote));
    expect(result.current.undo.canUndo).toBe(false);
    act(() => result.current.undo.undo());
    expect(result.current.graph.operators.map(o => o.operatorID)).toEqual(["theirs"]);
  });
});

function setupLocked(locked: ReadonlySet<string>) {
  const doc = new Y.Doc();
  const hook = renderHook(
    ({ d, o, l }: { d: Y.Doc; o: object; l: ReadonlySet<string> }) => ({
      undo: useUndo(d, o, l),
      graph: useWorkflowGraph(d),
    }),
    { initialProps: { d: doc, o: local, l: locked } },
  );
  return { doc, ...hook };
}

describe("useUndo with locks", () => {
  it("skips an undo step that changes a locked operator and keeps it on the stack", () => {
    const { doc, result, rerender } = setupLocked(new Set(["a"]));
    act(() => addOperator(doc, op("a"), { x: 0, y: 0 }, local));

    act(() => result.current.undo.undo());
    expect(result.current.graph.operators.map(o => o.operatorID)).toEqual(["a"]);
    expect(result.current.undo.canUndo).toBe(true);

    // Once the lock is released the same step can be undone.
    rerender({ d: doc, o: local, l: new Set<string>() });
    act(() => result.current.undo.undo());
    expect(result.current.graph.operators).toEqual([]);
  });

  it("skips a property edit to a locked operator", () => {
    const { doc, result, rerender } = setupLocked(new Set<string>());
    act(() => addOperator(doc, op("a"), { x: 0, y: 0 }, local));
    act(() => patchOperatorProperties(doc, "a", { limit: 5 }, [], local));
    // The lock arrives after the edit: undoing the property change must now be skipped.
    rerender({ d: doc, o: local, l: new Set(["a"]) });
    act(() => result.current.undo.undo());
    expect(result.current.graph.operators[0].operatorProperties).toEqual({ limit: 5 });
  });

  it("skips an undo that would re-add a link to a locked operator", () => {
    const { doc, result, rerender } = setupLocked(new Set<string>());
    act(() => addOperator(doc, op("a"), { x: 0, y: 0 }, local));
    act(() => addOperator(doc, op("b"), { x: 0, y: 0 }, local));
    act(() =>
      addLink(
        doc,
        {
          linkID: "ab",
          source: { operatorID: "a", portID: "output-0" },
          target: { operatorID: "b", portID: "input-0" },
        },
        local,
      ),
    );
    // Removing "b" removes the link too; undoing that step would bring the link back to locked "a".
    act(() => doc.getMap("operatorIDMap").delete("b"));
    act(() => doc.getMap("operatorLinkMap").delete("ab"));
    rerender({ d: doc, o: local, l: new Set(["a"]) });
    act(() => result.current.undo.undo());
    expect(doc.getMap("operatorLinkMap").has("ab")).toBe(false);
  });

  it("still undoes steps that touch only unlocked operators", () => {
    const { doc, result } = setupLocked(new Set(["locked"]));
    act(() => addOperator(doc, op("free"), { x: 0, y: 0 }, local));
    act(() => result.current.undo.undo());
    expect(result.current.graph.operators).toEqual([]);
  });
});

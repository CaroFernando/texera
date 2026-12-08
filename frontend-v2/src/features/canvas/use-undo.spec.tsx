import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import * as Y from "yjs";
import { addOperator, type OperatorPredicate } from "@texera-v2/protocol";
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

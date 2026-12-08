import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import * as Y from "yjs";
import { addOperator, moveElement, removeOperator, type OperatorPredicate } from "@texera-v2/protocol";
import { useWorkflowGraph } from "./use-workflow-graph";

const origin = { name: "test" };

function op(id: string): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: "Filter",
    operatorVersion: "1",
    operatorProperties: {},
    inputPorts: [{ portID: "input-0" }],
    outputPorts: [{ portID: "output-0" }],
    showAdvanced: false,
  };
}

describe("useWorkflowGraph", () => {
  it("reflects addOperator, moveElement and removeOperator", () => {
    const doc = new Y.Doc();
    const { result } = renderHook(() => useWorkflowGraph(doc));
    expect(result.current.operators).toEqual([]);

    act(() => addOperator(doc, op("a"), { x: 10, y: 20 }, origin));
    expect(result.current.operators.map(o => o.operatorID)).toEqual(["a"]);
    expect(result.current.positions).toEqual({ a: { x: 10, y: 20 } });

    act(() => moveElement(doc, "a", { x: 99, y: 5 }, origin));
    expect(result.current.positions).toEqual({ a: { x: 99, y: 5 } });

    act(() => removeOperator(doc, "a", origin));
    expect(result.current.operators).toEqual([]);
    expect(result.current.positions).toEqual({});
  });

  it("returns the same snapshot object while nothing changes", () => {
    const doc = new Y.Doc();
    addOperator(doc, op("a"), { x: 0, y: 0 }, origin);
    const { result, rerender } = renderHook(() => useWorkflowGraph(doc));
    const first = result.current;
    rerender();
    rerender();
    expect(result.current).toBe(first);
  });

  it("returns a new snapshot after a change", () => {
    const doc = new Y.Doc();
    const { result } = renderHook(() => useWorkflowGraph(doc));
    const before = result.current;
    act(() => addOperator(doc, op("a"), { x: 0, y: 0 }, origin));
    expect(result.current).not.toBe(before);
  });

  it("stops observing the doc after unmount", () => {
    const doc = new Y.Doc();
    const { result, unmount } = renderHook(() => useWorkflowGraph(doc));
    unmount();
    addOperator(doc, op("a"), { x: 0, y: 0 }, origin);
    expect(result.current.operators).toEqual([]);
  });
});

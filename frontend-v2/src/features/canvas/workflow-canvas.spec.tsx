import "./test-dom";
import { fireEvent, render } from "@testing-library/react";
import * as Y from "yjs";
import { addLink, addOperator, type OperatorPredicate } from "@texera-v2/protocol";
import { describe, expect, it, vi } from "vitest";
import { WorkflowCanvas } from "./WorkflowCanvas";
import { deleteSelection } from "./graph-edits";

const origin = { name: "canvas-test" };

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

function docWithTwoOperators(): Y.Doc {
  const doc = new Y.Doc();
  addOperator(doc, op("a"), { x: 0, y: 0 }, origin);
  addOperator(doc, op("b"), { x: 200, y: 0 }, origin);
  addLink(
    doc,
    {
      linkID: "l1",
      source: { operatorID: "a", portID: "output-0" },
      target: { operatorID: "b", portID: "input-0" },
    },
    origin,
  );
  return doc;
}

describe("deleteSelection", () => {
  it("removes the operator and every link touching it", () => {
    const doc = docWithTwoOperators();
    deleteSelection(doc, ["a"], [], origin);
    const maps = doc.getMap("operatorIDMap");
    expect([...maps.keys()]).toEqual(["b"]);
    expect(doc.getMap("operatorLinkMap").size).toBe(0);
  });

  it("removes only the given links when no operator is selected", () => {
    const doc = docWithTwoOperators();
    deleteSelection(doc, [], ["l1"], origin);
    expect(doc.getMap("operatorLinkMap").size).toBe(0);
    expect([...doc.getMap("operatorIDMap").keys()].sort()).toEqual(["a", "b"]);
  });

  it("ignores ids that do not exist", () => {
    const doc = docWithTwoOperators();
    expect(() => deleteSelection(doc, ["missing"], ["missing-link"], origin)).not.toThrow();
    expect(doc.getMap("operatorIDMap").size).toBe(2);
  });
});

describe("WorkflowCanvas", () => {
  it("renders one React Flow node per operator in the doc", () => {
    const doc = docWithTwoOperators();
    const { container } = render(
      <WorkflowCanvas doc={doc} origin={origin} selection={[]} onSelectionChange={() => {}} />,
    );
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(2);
  });

  it("deletes the selected operator on Delete and clears the selection", () => {
    const doc = docWithTwoOperators();
    const onSelectionChange = vi.fn();
    render(<WorkflowCanvas doc={doc} origin={origin} selection={["a"]} onSelectionChange={onSelectionChange} />);

    fireEvent.keyDown(window, { key: "Delete" });

    expect([...doc.getMap("operatorIDMap").keys()]).toEqual(["b"]);
    expect(doc.getMap("operatorLinkMap").size).toBe(0);
    expect(onSelectionChange).toHaveBeenCalledWith([]);
  });

  it("does not delete anything in read-only mode", () => {
    const doc = docWithTwoOperators();
    render(<WorkflowCanvas doc={doc} origin={origin} readOnly selection={["a"]} onSelectionChange={() => {}} />);
    fireEvent.keyDown(window, { key: "Delete" });
    expect(doc.getMap("operatorIDMap").size).toBe(2);
  });
});

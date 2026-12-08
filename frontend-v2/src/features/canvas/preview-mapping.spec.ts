import { describe, expect, it } from "vitest";
import {
  EMPTY_WORKFLOW_CONTENT,
  type Command,
  type OperatorLink,
  type OperatorPredicate,
  type WorkflowContent,
} from "@texera-v2/protocol";
import { NODE_BOX, LAYOUT_STEP } from "@texera-v2/protocol";
import { buildPreview, formatPreviewValue, graphToContent, propertyChanges } from "./preview-mapping";

const overlapping = (p: { x: number; y: number }, q: { x: number; y: number }) =>
  Math.abs(p.x - q.x) < NODE_BOX.width && Math.abs(p.y - q.y) < NODE_BOX.height;

function op(id: string, props: Record<string, unknown> = {}): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: "Filter",
    operatorVersion: "1",
    operatorProperties: props,
    inputPorts: [{ portID: "input-0" }],
    outputPorts: [{ portID: "output-0" }],
    showAdvanced: false,
  };
}

function link(id: string, from: string, to: string): OperatorLink {
  return {
    linkID: id,
    source: { operatorID: from, portID: "output-0" },
    target: { operatorID: to, portID: "input-0" },
  };
}

function workflow(): WorkflowContent {
  return {
    ...structuredClone(EMPTY_WORKFLOW_CONTENT),
    operators: [op("a", { column: "name", limit: 10 }), op("b")],
    operatorPositions: { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } },
    links: [link("l1", "a", "b")],
  };
}

describe("formatPreviewValue", () => {
  it("stringifies values and marks missing ones", () => {
    expect(formatPreviewValue("name")).toBe('"name"');
    expect(formatPreviewValue(10)).toBe("10");
    expect(formatPreviewValue(undefined)).toBe("unset");
  });

  it("truncates long values with an ellipsis", () => {
    const out = formatPreviewValue("x".repeat(200), 20);
    expect(out).toHaveLength(20);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("propertyChanges", () => {
  it("lists changed properties, the name and the disabled flag only", () => {
    const before = op("a", { column: "name", limit: 10 });
    const after = { ...op("a", { column: "age", limit: 10 }), isDisabled: true, customDisplayName: "Ages" };
    expect(propertyChanges(before, after)).toEqual([
      { label: "Name", before: "unset", after: '"Ages"' },
      { label: "Disabled", before: "false", after: "true" },
      { label: "column", before: '"name"', after: '"age"' },
    ]);
  });

  it("reports nothing when nothing changed", () => {
    expect(propertyChanges(op("a", { x: 1 }), op("a", { x: 1 }))).toEqual([]);
  });
});

describe("buildPreview", () => {
  it("marks added operators and links as ghosts, with their rationale", () => {
    const commands: Command[] = [
      {
        id: "c1",
        op: "addOperator",
        operator: op("c"),
        position: { x: 400, y: 0 },
        rationale: "Count the rows",
      },
      { id: "c2", op: "addLink", link: link("l2", "b", "c"), rationale: "Feed the count" },
    ];
    const plan = buildPreview(workflow(), commands);
    expect(plan.operators.c).toEqual({ kind: "added", rationales: ["Count the rows"], changes: [] });
    expect(plan.links.l2).toEqual({ kind: "added", rationales: ["Feed the count"], changes: [] });
    expect(plan.ghostOperators.map(o => o.operatorID)).toEqual(["c"]);
    expect(plan.ghostLinks.map(l => l.linkID)).toEqual(["l2"]);
    // Placed one step right of "b", its upstream (layoutAddedOperators), not at the drafted x=400.
    expect(plan.content.operatorPositions.c).toEqual({ x: 460, y: 0 });
  });

  it("places an added operator that lands on an existing one at a free spot", () => {
    const plan = buildPreview(workflow(), [
      { id: "c1", op: "addOperator", operator: op("c"), position: { x: 0, y: 0 }, rationale: "Count" },
    ]);
    const spot = plan.content.operatorPositions.c;
    expect(overlapping(spot, { x: 0, y: 0 })).toBe(false);
    expect(overlapping(spot, { x: 200, y: 0 })).toBe(false);
  });

  it("places an operator chained to an upstream one to the right of it", () => {
    const plan = buildPreview(workflow(), [
      { id: "c1", op: "addOperator", operator: op("x"), position: { x: 0, y: 0 }, rationale: "" },
      { id: "c2", op: "addOperator", operator: op("y"), position: { x: 0, y: 0 }, rationale: "" },
      { id: "c3", op: "addLink", link: link("lx", "b", "x"), rationale: "" },
      { id: "c4", op: "addLink", link: link("ly", "x", "y"), rationale: "" },
    ]);
    const pos = plan.content.operatorPositions;
    expect(pos.x.x).toBe(200 + LAYOUT_STEP.x);
    expect(pos.x.y).toBe(0);
    expect(pos.y.x).toBe(pos.x.x + LAYOUT_STEP.x);
    expect(overlapping(pos.x, pos.y)).toBe(false);
  });

  it("marks modified operators with the property diff", () => {
    const plan = buildPreview(workflow(), [
      { id: "c1", op: "setProperties", operatorId: "a", set: { column: "age" }, rationale: "Use age" },
    ]);
    expect(plan.operators.a.kind).toBe("modified");
    expect(plan.operators.a.rationales).toEqual(["Use age"]);
    expect(plan.operators.a.changes).toEqual([{ label: "column", before: '"name"', after: '"age"' }]);
    expect(plan.ghostOperators).toEqual([]);
  });

  it("marks renamed and disabled operators as modified", () => {
    const plan = buildPreview(workflow(), [
      { id: "c1", op: "renameOperator", operatorId: "a", displayName: "Names", rationale: "" },
      { id: "c2", op: "setDisabled", operatorId: "b", disabled: true, rationale: "Skip for now" },
    ]);
    expect(plan.operators.a.changes).toEqual([{ label: "Name", before: "unset", after: '"Names"' }]);
    expect(plan.operators.a.rationales).toEqual([]);
    expect(plan.operators.b.changes).toEqual([{ label: "Disabled", before: "false", after: "true" }]);
    expect(plan.operators.b.rationales).toEqual(["Skip for now"]);
  });

  it("marks removed operators and the links that go with them", () => {
    const plan = buildPreview(workflow(), [{ id: "c1", op: "removeOperator", operatorId: "b", rationale: "Unused" }]);
    expect(plan.operators.b).toEqual({ kind: "removed", rationales: ["Unused"], changes: [] });
    expect(plan.links.l1).toEqual({ kind: "removed", rationales: ["Unused"], changes: [] });
  });

  it("marks removed links", () => {
    const plan = buildPreview(workflow(), [{ id: "c1", op: "removeLink", linkId: "l1", rationale: "Not needed" }]);
    expect(plan.links.l1).toEqual({ kind: "removed", rationales: ["Not needed"], changes: [] });
    expect(plan.operators.a).toBeUndefined();
  });

  it("does not show annotate commands as structural changes", () => {
    const plan = buildPreview(workflow(), [
      { id: "c1", op: "annotate", operatorId: "a", text: "Check", rationale: "x" },
    ]);
    expect(plan.operators).toEqual({});
    expect(plan.links).toEqual({});
  });

  it("deduplicates rationales and reports commands that cannot apply", () => {
    const plan = buildPreview(workflow(), [
      { id: "c1", op: "setProperties", operatorId: "a", set: { limit: 5 }, rationale: "Smaller" },
      { id: "c2", op: "setProperties", operatorId: "a", set: { limit: 6 }, rationale: "Smaller" },
      { id: "c3", op: "setProperties", operatorId: "missing", set: {}, rationale: "Nope" },
    ]);
    expect(plan.operators.a.rationales).toEqual(["Smaller"]);
    expect(plan.errors).toEqual([{ commandId: "c3", message: "operator missing does not exist" }]);
  });

  it("never mutates the input content", () => {
    const before = workflow();
    const snapshot = JSON.stringify(before);
    buildPreview(before, [{ id: "c1", op: "removeOperator", operatorId: "a", rationale: "" }]);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("returns an empty plan for an empty command list", () => {
    const plan = buildPreview(workflow(), []);
    expect(plan.operators).toEqual({});
    expect(plan.links).toEqual({});
    expect(plan.ghostOperators).toEqual([]);
  });
});

describe("graphToContent", () => {
  it("maps the live graph onto the protocol content shape", () => {
    const content = graphToContent({
      operators: [op("a")],
      links: [],
      positions: { a: { x: 1, y: 2 } },
    });
    expect(content.operatorPositions).toEqual({ a: { x: 1, y: 2 } });
    expect(content.operators.map(o => o.operatorID)).toEqual(["a"]);
    expect(content.commentBoxes).toEqual([]);
  });
});

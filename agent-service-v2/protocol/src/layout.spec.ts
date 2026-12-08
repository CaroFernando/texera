import { describe, expect, it } from "vitest";
import type { OperatorPredicate } from "./graph";
import type { Command } from "./commands";
import { EMPTY_WORKFLOW_CONTENT, type WorkflowContent } from "./workflow";
import { freeSpot, layoutAddedOperators, LAYOUT_STEP, NODE_BOX } from "./layout";

const op = (id: string): OperatorPredicate => ({
  operatorID: id,
  operatorType: "X",
  operatorVersion: "1",
  operatorProperties: {},
  inputPorts: [{ portID: "input-0" }] as OperatorPredicate["inputPorts"],
  outputPorts: [{ portID: "output-0" }] as OperatorPredicate["outputPorts"],
  showAdvanced: false,
});
const wf = (positions: Record<string, { x: number; y: number }>): WorkflowContent => ({
  ...structuredClone(EMPTY_WORKFLOW_CONTENT),
  operators: Object.keys(positions).map(op),
  operatorPositions: positions,
});
const add = (id: string, x = 0, y = 0): Command => ({
  id: `c-${id}`,
  rationale: "r",
  op: "addOperator",
  operator: op(id),
  position: { x, y },
});
const link = (from: string, to: string): Command => ({
  id: `l-${from}-${to}`,
  rationale: "r",
  op: "addLink",
  link: {
    linkID: `l-${from}-${to}`,
    source: { operatorID: from, portID: "output-0" },
    target: { operatorID: to, portID: "input-0" },
  },
});
const clash = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) < NODE_BOX.width && Math.abs(a.y - b.y) < NODE_BOX.height;

describe("layoutAddedOperators", () => {
  it("places a linked new operator one step right of its upstream when that spot is free", () => {
    const out = layoutAddedOperators(wf({ a: { x: 100, y: 100 } }), [add("n", 999, 999), link("a", "n")]);
    expect(out[0]).toMatchObject({ position: { x: 100 + LAYOUT_STEP.x, y: 100 } });
  });

  it("moves off an existing operator sitting where it would go", () => {
    const content = wf({ a: { x: 0, y: 0 }, b: { x: LAYOUT_STEP.x, y: 0 } });
    const out = layoutAddedOperators(content, [add("n"), link("a", "n")]);
    const p = (out[0] as Extract<Command, { op: "addOperator" }>).position;
    expect(clash(p, { x: LAYOUT_STEP.x, y: 0 })).toBe(false);
    expect(clash(p, { x: 0, y: 0 })).toBe(false);
  });

  it("keeps several new operators apart from each other", () => {
    const content = wf({ a: { x: 0, y: 0 } });
    const out = layoutAddedOperators(content, [
      add("n1"),
      add("n2"),
      add("n3"),
      link("a", "n1"),
      link("a", "n2"),
      link("a", "n3"),
    ]);
    const ps = out.slice(0, 3).map(c => (c as Extract<Command, { op: "addOperator" }>).position);
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) expect(clash(ps[i], ps[j])).toBe(false);
  });

  it("chains: an operator fed by another new operator goes right of it", () => {
    const out = layoutAddedOperators(wf({ a: { x: 0, y: 0 } }), [
      add("n1"),
      add("n2"),
      link("a", "n1"),
      link("n1", "n2"),
    ]);
    const [p1, p2] = out.slice(0, 2).map(c => (c as Extract<Command, { op: "addOperator" }>).position);
    expect(p2.x).toBe(p1.x + LAYOUT_STEP.x);
  });

  it("frees the spot of an operator the same proposal removes, and leaves other commands untouched", () => {
    const content = wf({ a: { x: 0, y: 0 }, b: { x: LAYOUT_STEP.x, y: 0 } });
    const rm: Command = { id: "rm", rationale: "r", op: "removeOperator", operatorId: "b" };
    const l = link("a", "n");
    const out = layoutAddedOperators(content, [rm, add("n"), l]);
    expect(out[0]).toBe(rm);
    expect(out[2]).toBe(l);
    expect(out[1]).toMatchObject({ position: { x: LAYOUT_STEP.x, y: 0 } });
  });

  it("freeSpot returns the preferred spot when nothing is there", () => {
    expect(freeSpot({ x: 5, y: 5 }, [])).toEqual({ x: 5, y: 5 });
  });
});

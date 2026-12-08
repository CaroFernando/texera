import { describe, expect, it } from "vitest";
import type { OperatorLink } from "@texera-v2/protocol";
import { diffWorkflows } from "./diff";
import { operator, workflow } from "../collab/fixtures";

const link = (id: string, from: string, to: string): OperatorLink => ({
  linkID: id,
  source: { operatorID: from, portID: "output-0" },
  target: { operatorID: to, portID: "input-0" },
});

describe("diffWorkflows", () => {
  it("returns nothing for unchanged content", () => {
    const wf = workflow({
      operators: [operator("a", { x: 1 })],
      operatorPositions: { a: { x: 0, y: 0 } },
      links: [link("l", "a", "b")],
    });
    expect(diffWorkflows(wf, structuredClone(wf))).toEqual([]);
  });

  it("reports addOperator and removeOperator with the operator JSON", () => {
    const op = operator("a");
    expect(diffWorkflows(workflow(), workflow({ operators: [op] }))).toEqual([
      { op: "addOperator", entityId: "a", before: null, after: op },
    ]);
    expect(diffWorkflows(workflow({ operators: [op] }), workflow())).toEqual([
      { op: "removeOperator", entityId: "a", before: op, after: null },
    ]);
  });

  it("reports only the changed top-level operatorProperties keys", () => {
    const before = workflow({ operators: [operator("a", { keep: 1, change: 2 })] });
    const after = workflow({ operators: [operator("a", { keep: 1, change: 3, added: "x" })] });
    expect(diffWorkflows(before, after)).toEqual([
      { op: "setProperties", entityId: "a", before: { change: 2, added: null }, after: { change: 3, added: "x" } },
    ]);
  });

  it("does not report a property change when only the key order differs", () => {
    const before = workflow({ operators: [operator("a", { p: { x: 1, y: 2 } })] });
    const after = workflow({ operators: [operator("a", { p: { y: 2, x: 1 } })] });
    expect(diffWorkflows(before, after)).toEqual([]);
  });

  it("reports renameOperator for customDisplayName", () => {
    const before = workflow({ operators: [operator("a")] });
    const after = workflow({ operators: [{ ...operator("a"), customDisplayName: "Flights" }] });
    expect(diffWorkflows(before, after)).toEqual([
      { op: "renameOperator", entityId: "a", before: null, after: "Flights" },
    ]);
  });

  it("reports toggleOperator for each changed flag, including a flag turned off", () => {
    const before = workflow({ operators: [{ ...operator("a"), viewResult: false, isDisabled: true }] });
    const after = workflow({ operators: [{ ...operator("a"), viewResult: true, isDisabled: false }] });
    const toggles = diffWorkflows(before, after);
    expect(toggles).toEqual([
      { op: "toggleOperator", entityId: "a", before: { isDisabled: true }, after: { isDisabled: false } },
      { op: "toggleOperator", entityId: "a", before: { viewResult: false }, after: { viewResult: true } },
    ]);
  });

  it("reports addLink and removeLink", () => {
    const l = link("l1", "a", "b");
    expect(diffWorkflows(workflow(), workflow({ links: [l] }))).toEqual([
      { op: "addLink", entityId: "l1", before: null, after: l },
    ]);
    expect(diffWorkflows(workflow({ links: [l] }), workflow())).toEqual([
      { op: "removeLink", entityId: "l1", before: l, after: null },
    ]);
  });

  it("reports moveOperator only for operators that exist on both sides", () => {
    const before = workflow({ operators: [operator("a")], operatorPositions: { a: { x: 0, y: 0 } } });
    const after = workflow({
      operators: [operator("a")],
      operatorPositions: { a: { x: 10, y: 5 }, ghost: { x: 1, y: 1 } },
    });
    expect(diffWorkflows(before, after)).toEqual([
      { op: "moveOperator", entityId: "a", before: { x: 0, y: 0 }, after: { x: 10, y: 5 } },
    ]);
  });

  it("does not report a move for a newly added operator", () => {
    const after = workflow({ operators: [operator("a")], operatorPositions: { a: { x: 3, y: 3 } } });
    const drafts = diffWorkflows(workflow(), after);
    expect(drafts.map(d => d.op)).toEqual(["addOperator"]);
  });

  it("reports setSettings when settings change", () => {
    const before = workflow();
    const after = workflow({ settings: { dataTransferBatchSize: 100, executionMode: "MATERIALIZED" } });
    expect(diffWorkflows(before, after)).toEqual([
      { op: "setSettings", entityId: null, before: before.settings, after: after.settings },
    ]);
  });

  it("reports several kinds of change together", () => {
    const before = workflow({ operators: [operator("a")], operatorPositions: { a: { x: 0, y: 0 } } });
    const after = workflow({
      operators: [operator("a", { q: 1 }), operator("b")],
      operatorPositions: { a: { x: 1, y: 0 }, b: { x: 2, y: 2 } },
      links: [link("l", "a", "b")],
    });
    expect(diffWorkflows(before, after).map(d => d.op)).toEqual([
      "addOperator",
      "setProperties",
      "addLink",
      "moveOperator",
    ]);
  });
});

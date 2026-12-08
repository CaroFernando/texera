import { describe, expect, it } from "vitest";
import type { OperatorPredicate } from "./graph";
import { EMPTY_WORKFLOW_CONTENT, type WorkflowContent } from "./workflow";
import { terminalOperatorIds, toLogicalPlan } from "./execution";

const op = (id: string, over: Partial<OperatorPredicate> = {}): OperatorPredicate => ({
  operatorID: id,
  operatorType: id.split("-")[0],
  operatorVersion: "1",
  operatorProperties: { p: id },
  inputPorts: [{ portID: "input-0" }, { portID: "input-1" }] as OperatorPredicate["inputPorts"],
  outputPorts: [{ portID: "output-0" }] as OperatorPredicate["outputPorts"],
  showAdvanced: false,
  ...over,
});
const link = (id: string, from: string, to: string, toPort = "input-0") => ({
  linkID: id,
  source: { operatorID: from, portID: "output-0" },
  target: { operatorID: to, portID: toPort },
});
const wf = (ops: OperatorPredicate[], links: ReturnType<typeof link>[]): WorkflowContent => ({
  ...structuredClone(EMPTY_WORKFLOW_CONTENT),
  operators: ops,
  links,
});

describe("toLogicalPlan (port of the Angular getLogicalPlanRequest)", () => {
  it("spreads properties, maps ports to indexes and keeps view/reuse flags", () => {
    const plan = toLogicalPlan(
      wf(
        [op("Scan-1"), op("Join-1", { viewResult: true, markedForReuse: true }), op("Scan-2")],
        [link("l1", "Scan-1", "Join-1"), link("l2", "Scan-2", "Join-1", "input-1")],
      ),
    );
    expect(plan.operators.map(o => o.operatorID)).toEqual(["Join-1", "Scan-1", "Scan-2"]);
    expect(plan.operators[0]).toMatchObject({ p: "Join-1", operatorType: "Join", inputPorts: expect.any(Array) });
    expect(plan.links).toEqual([
      {
        fromOpId: "Scan-1",
        fromPortId: { id: 0, internal: false },
        toOpId: "Join-1",
        toPortId: { id: 0, internal: false },
      },
      {
        fromOpId: "Scan-2",
        fromPortId: { id: 0, internal: false },
        toOpId: "Join-1",
        toPortId: { id: 1, internal: false },
      },
    ]);
    expect(plan.opsToViewResult).toEqual(["Join-1"]);
    expect(plan.opsToReuseResult).toEqual(["Join-1"]);
  });

  it("leaves out disabled operators and the links touching them", () => {
    const plan = toLogicalPlan(
      wf([op("A-1"), op("B-1", { isDisabled: true }), op("C-1")], [link("l1", "A-1", "B-1"), link("l2", "B-1", "C-1")]),
    );
    expect(plan.operators.map(o => o.operatorID).sort()).toEqual(["A-1", "C-1"]);
    expect(plan.links).toEqual([]);
  });

  it("only includes what a target operator needs", () => {
    const content = wf(
      [op("A-1"), op("B-1"), op("C-1"), op("D-1")],
      [link("l1", "A-1", "B-1"), link("l2", "B-1", "C-1"), link("l3", "A-1", "D-1")],
    );
    const plan = toLogicalPlan(content, "B-1");
    expect(plan.operators.map(o => o.operatorID)).toEqual(["B-1", "A-1"]);
    expect(plan.links.map(l => `${l.fromOpId}>${l.toOpId}`)).toEqual(["A-1>B-1"]);
    expect(terminalOperatorIds(content).sort()).toEqual(["C-1", "D-1"]);
  });
});

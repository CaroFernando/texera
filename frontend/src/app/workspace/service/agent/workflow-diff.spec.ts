/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { diffWorkflows, isEmptyDiff } from "./workflow-diff";
import { WorkflowContent } from "../../../common/type/workflow";
import { OperatorLink, OperatorPredicate } from "../../types/workflow-common.interface";

function op(id: string, type: string, props: Record<string, any> = {}, extra: Partial<OperatorPredicate> = {}) {
  return {
    operatorID: id,
    operatorType: type,
    operatorVersion: "1",
    operatorProperties: props,
    inputPorts: [],
    outputPorts: [],
    showAdvanced: false,
    ...extra,
  } as OperatorPredicate;
}

function link(id: string, from: string, to: string, fromPort = "output-0", toPort = "input-0"): OperatorLink {
  return { linkID: id, source: { operatorID: from, portID: fromPort }, target: { operatorID: to, portID: toPort } };
}

function content(operators: OperatorPredicate[], links: OperatorLink[] = [], positions = {}): WorkflowContent {
  return { operators, links, operatorPositions: positions, commentBoxes: [], settings: {} as any };
}

describe("diffWorkflows", () => {
  const scan = op("op1", "CSVFileScan", { fileName: "people.csv" });
  const filter = op("op2", "Filter", { predicates: [{ attribute: "age", condition: ">", value: "30" }] });

  it("finds nothing between identical workflows", () => {
    const wf = content([scan, filter], [link("l1", "op1", "op2")]);

    const diff = diffWorkflows(wf, structuredClone(wf));

    expect(isEmptyDiff(diff)).toBe(true);
    expect(diff).toEqual({ added: [], removed: [], modified: [], addedLinks: [], removedLinks: [] });
  });

  it("lists added and removed operators by display name, falling back to the type", () => {
    const named = op("op3", "Aggregate", {}, { customDisplayName: "Count per city" });

    const diff = diffWorkflows(content([scan, filter]), content([scan, named]));

    expect(diff.added).toEqual([{ operatorID: "op3", operatorType: "Aggregate", displayName: "Count per city" }]);
    expect(diff.removed).toEqual([{ operatorID: "op2", operatorType: "Filter", displayName: "Filter" }]);
    expect(diff.modified).toEqual([]);
    expect(isEmptyDiff(diff)).toBe(false);
  });

  it("reports a changed property with its before and after values", () => {
    const changed = op("op1", "CSVFileScan", { fileName: "other.csv" });

    const diff = diffWorkflows(content([scan]), content([changed]));

    expect(diff.modified).toEqual([
      {
        operatorID: "op1",
        operatorType: "CSVFileScan",
        displayName: "CSVFileScan",
        changes: [{ path: "fileName", before: "people.csv", after: "other.csv" }],
      },
    ]);
  });

  it("flattens nested property objects into dotted paths and reports added and removed keys", () => {
    const before = op("op1", "X", { a: { b: 1, gone: true } });
    const after = op("op1", "X", { a: { b: 2, fresh: "y" } });

    const changes = diffWorkflows(content([before]), content([after])).modified[0].changes;

    expect(changes).toEqual([
      { path: "a.b", before: 1, after: 2 },
      { path: "a.gone", before: true, after: undefined },
      { path: "a.fresh", before: undefined, after: "y" },
    ]);
  });

  it("compares arrays as whole values rather than element by element", () => {
    const after = op("op2", "Filter", { predicates: [{ attribute: "age", condition: ">", value: "40" }] });

    const changes = diffWorkflows(content([filter]), content([after])).modified[0].changes;

    const [before, now] = [filter.operatorProperties["predicates"], after.operatorProperties["predicates"]];
    expect(changes).toEqual([{ path: "predicates", before, after: now }]);
  });

  it("counts a rename as a change and shows the operator under its new name", () => {
    const renamed = op("op1", "CSVFileScan", { fileName: "people.csv" }, { customDisplayName: "Load people" });

    const diff = diffWorkflows(content([scan]), content([renamed]));

    expect(diff.modified[0].displayName).toBe("Load people");
    expect(diff.modified[0].changes).toEqual([{ path: "display name", before: undefined, after: "Load people" }]);
  });

  it("reports an operator whose type was changed in place, listing the type change first", () => {
    // Seen from a real agent run: "replace the bar chart with a pie chart" kept the operator id.
    const bar = op("op4", "BarChart", { categoryColumn: "city" });
    const pie = op("op4", "PieChart", { categoryColumn: "city" });

    const diff = diffWorkflows(content([bar]), content([pie]));

    expect(diff.added).toEqual([]);
    expect(diff.removed).toEqual([]);
    expect(diff.modified[0].changes).toEqual([{ path: "type", before: "BarChart", after: "PieChart" }]);
  });

  it("ignores operator positions", () => {
    const diff = diffWorkflows(
      content([scan], [], { op1: { x: 0, y: 0 } }),
      content([scan], [], { op1: { x: 9, y: 9 } })
    );

    expect(isEmptyDiff(diff)).toBe(true);
  });

  it("matches links by their endpoints, not their regenerated ids", () => {
    const diff = diffWorkflows(
      content([scan, filter], [link("l1", "op1", "op2")]),
      content([scan, filter], [link("l9", "op1", "op2")])
    );

    expect(diff.addedLinks).toEqual([]);
    expect(diff.removedLinks).toEqual([]);
  });

  it("names the operators at both ends of an added or removed link", () => {
    const agg = op("op3", "Aggregate");
    const before = content([scan, filter, agg], [link("l1", "op1", "op2")]);
    const after = content([scan, filter, agg], [link("l2", "op2", "op3")]);

    const diff = diffWorkflows(before, after);

    expect(diff.addedLinks).toEqual([{ source: "Filter", target: "Aggregate", sourceID: "op2", targetID: "op3" }]);
    expect(diff.removedLinks).toEqual([{ source: "CSVFileScan", target: "Filter", sourceID: "op1", targetID: "op2" }]);
  });

  it("names a link end that exists on only one side, and falls back to the id when on neither", () => {
    const before = content([scan], []);
    const after = content([scan, filter], [link("l1", "op1", "op2"), link("l2", "op2", "ghost")]);

    const diff = diffWorkflows(before, after);

    expect(diff.addedLinks).toEqual([
      { source: "CSVFileScan", target: "Filter", sourceID: "op1", targetID: "op2" },
      { source: "Filter", target: "ghost", sourceID: "op2", targetID: "ghost" },
    ]);
  });

  it("treats a missing links list as empty", () => {
    const diff = diffWorkflows({ operators: [scan] } as any, { operators: [scan], links: undefined } as any);

    expect(isEmptyDiff(diff)).toBe(true);
  });

  it.each([null, undefined, 42, "x", { operators: "nope" }, { operators: [{ noId: true }] }])(
    "throws on malformed content: %p",
    bad => {
      expect(() => diffWorkflows(bad as any, content([scan]))).toThrow("Malformed workflow content");
      expect(() => diffWorkflows(content([scan]), bad as any)).toThrow("Malformed workflow content");
    }
  );
});

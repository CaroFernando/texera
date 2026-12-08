import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import type { OperatorPredicate } from "./graph";
import type { WorkflowContent } from "./workflow";
import { EMPTY_WORKFLOW_CONTENT } from "./workflow";
import {
  applyCommands,
  applyCommandsToDoc,
  baseRevisions,
  checkStale,
  CommandSchema,
  inverseCommands,
  lockedOperatorIds,
  touchedEntities,
  type Command,
} from "./commands";
import { workflowToYDoc, yDocToWorkflow } from "./yjs";

const op = (id: string, type = "Filter", props: Record<string, unknown> = {}): OperatorPredicate => ({
  operatorID: id,
  operatorType: type,
  operatorVersion: "1",
  operatorProperties: props,
  inputPorts: [{ portID: "input-0" }] as OperatorPredicate["inputPorts"],
  outputPorts: [{ portID: "output-0" }] as OperatorPredicate["outputPorts"],
  showAdvanced: false,
});
const link = (id: string, from: string, to: string) => ({
  linkID: id,
  source: { operatorID: from, portID: "output-0" },
  target: { operatorID: to, portID: "input-0" },
});
const wf = (): WorkflowContent => ({
  ...structuredClone(EMPTY_WORKFLOW_CONTENT),
  operators: [op("scan", "CSVFileScan"), op("filter", "Filter", { predicates: [] })],
  operatorPositions: { scan: { x: 0, y: 0 }, filter: { x: 200, y: 0 } },
  links: [link("l1", "scan", "filter")],
});
const r = "because";

describe("applyCommands", () => {
  it("applies every command kind and leaves the input untouched", () => {
    const before = wf();
    const cmds: Command[] = [
      { id: "1", rationale: r, op: "addOperator", operator: op("sort", "Sort"), position: { x: 400, y: 0 } },
      { id: "2", rationale: r, op: "addLink", link: link("l2", "filter", "sort") },
      { id: "3", rationale: r, op: "setProperties", operatorId: "filter", set: { predicates: [{ a: 1 }] } },
      { id: "4", rationale: r, op: "renameOperator", operatorId: "filter", displayName: "Keep adults" },
      { id: "5", rationale: r, op: "setDisabled", operatorId: "scan", disabled: true },
      { id: "6", rationale: r, op: "annotate", operatorId: "sort", text: "sorted by age" },
    ];
    const res = applyCommands(before, cmds);
    expect(res.errors).toEqual([]);
    expect(res.applied).toHaveLength(6);
    expect(res.content.operators.map(o => o.operatorID)).toEqual(["scan", "filter", "sort"]);
    expect(res.content.links.map(l => l.linkID)).toEqual(["l1", "l2"]);
    const filter = res.content.operators.find(o => o.operatorID === "filter")!;
    expect(filter.operatorProperties.predicates).toEqual([{ a: 1 }]);
    expect(filter.customDisplayName).toBe("Keep adults");
    expect(res.content.operators[0].isDisabled).toBe(true);
    expect(before).toEqual(wf());
  });

  it("removeOperator also removes its links and position", () => {
    const res = applyCommands(wf(), [{ id: "1", rationale: r, op: "removeOperator", operatorId: "filter" }]);
    expect(res.content.links).toEqual([]);
    expect(res.content.operatorPositions.filter).toBeUndefined();
  });

  it("reports invalid commands and keeps applying the rest", () => {
    const res = applyCommands(wf(), [
      { id: "a", rationale: r, op: "setProperties", operatorId: "ghost", set: {} },
      { id: "b", rationale: r, op: "addLink", link: link("l9", "scan", "filter") },
      {
        id: "c",
        rationale: r,
        op: "addLink",
        link: { ...link("l8", "scan", "filter"), target: { operatorID: "filter", portID: "nope" } },
      },
      { id: "d", rationale: r, op: "removeLink", linkId: "l1" },
    ]);
    expect(res.errors.map(e => e.commandId)).toEqual(["a", "b", "c"]);
    expect(res.applied).toEqual(["d"]);
  });

  it("validates commands with zod", () => {
    expect(CommandSchema.safeParse({ id: "1", rationale: r, op: "removeLink", linkId: "x" }).success).toBe(true);
    expect(CommandSchema.safeParse({ id: "1", rationale: r, op: "explode" }).success).toBe(false);
  });
});

describe("entities, locks and staleness", () => {
  const cmds: Command[] = [
    { id: "1", rationale: r, op: "setProperties", operatorId: "filter", set: { predicates: [{ a: 1 }] } },
    { id: "2", rationale: r, op: "addOperator", operator: op("sort", "Sort"), position: { x: 1, y: 1 } },
    { id: "3", rationale: r, op: "addLink", link: link("l2", "filter", "sort") },
  ];

  it("classifies touched entities and locks only existing modified/removed operators", () => {
    expect(touchedEntities(wf(), cmds)).toEqual({ added: ["sort", "l2"], modified: ["filter"], removed: [], read: [] });
    expect(lockedOperatorIds(wf(), cmds)).toEqual(["filter"]);
    const rm: Command[] = [{ id: "x", rationale: r, op: "removeOperator", operatorId: "scan" }];
    expect(touchedEntities(wf(), rm).removed.sort()).toEqual(["l1", "scan"]);
  });

  it("detects conflicts on modified entities and warnings on read ones", () => {
    const base = baseRevisions(wf(), [
      ...cmds,
      { id: "4", rationale: r, op: "annotate", operatorId: "scan", text: "t" },
    ]);
    expect(Object.keys(base).sort()).toEqual(["filter", "scan"]);
    const changed = wf();
    changed.operators[1].operatorProperties = { predicates: [{ b: 2 }] };
    changed.operators[0].operatorProperties = { fileName: "other.csv" };
    const res = checkStale(changed, cmds, base, wf());
    expect(res.conflicts).toEqual(["filter"]);
    expect(res.warnings).toEqual(["scan"]);
    expect(checkStale(wf(), cmds, base, wf())).toEqual({ conflicts: [], warnings: [] });
  });
});

describe("inverseCommands", () => {
  it("restores the original content", () => {
    const before = wf();
    const cmds: Command[] = [
      { id: "1", rationale: r, op: "setProperties", operatorId: "filter", set: { predicates: [{ a: 1 }], extra: 1 } },
      { id: "2", rationale: r, op: "addOperator", operator: op("sort", "Sort"), position: { x: 1, y: 1 } },
      { id: "3", rationale: r, op: "addLink", link: link("l2", "filter", "sort") },
      { id: "4", rationale: r, op: "renameOperator", operatorId: "scan", displayName: "Students" },
      { id: "5", rationale: r, op: "removeOperator", operatorId: "scan" },
    ];
    const after = applyCommands(before, cmds).content;
    const inv = inverseCommands(before, cmds);
    const restored = applyCommands(after, inv);
    expect(restored.errors).toEqual([]);
    expect(new Set(restored.content.operators.map(o => o.operatorID))).toEqual(new Set(["scan", "filter"]));
    const norm = (c: WorkflowContent) => ({
      operators: [...c.operators]
        .sort((a, b) => a.operatorID.localeCompare(b.operatorID))
        .map(o => ({ ...o, customDisplayName: o.customDisplayName || undefined })),
      links: [...c.links].sort((a, b) => a.linkID.localeCompare(b.linkID)),
      positions: c.operatorPositions,
    });
    expect(norm(restored.content)).toEqual(norm(before));
    expect(inv.every(c => c.rationale.startsWith("Revert: "))).toBe(true);
  });
});

describe("applyCommandsToDoc", () => {
  it("applies to a Yjs doc in one transaction with the origin and matches the pure reducer", () => {
    const doc = workflowToYDoc(wf());
    const origin = { source: "agent", proposalId: "p1" };
    const seen: unknown[] = [];
    doc.on("afterTransaction", (tr: Y.Transaction) => seen.push(tr.origin));
    const cmds: Command[] = [
      { id: "1", rationale: r, op: "setProperties", operatorId: "filter", set: { predicates: [{ a: 1 }] } },
      { id: "2", rationale: r, op: "addOperator", operator: op("sort", "Sort"), position: { x: 1, y: 1 } },
      { id: "3", rationale: r, op: "addLink", link: link("l2", "filter", "sort") },
      { id: "4", rationale: r, op: "removeLink", linkId: "missing" },
    ];
    const res = applyCommandsToDoc(doc, yDocToWorkflow(doc), cmds, origin);
    expect(seen).toEqual([origin]);
    expect(res.errors.map(e => e.commandId)).toEqual(["4"]);
    const out = yDocToWorkflow(doc);
    expect(out.operators.map(o => o.operatorID).sort()).toEqual(["filter", "scan", "sort"]);
    expect(out.links.map(l => l.linkID).sort()).toEqual(["l1", "l2"]);
    expect(out.operators.find(o => o.operatorID === "filter")!.operatorProperties.predicates).toEqual([{ a: 1 }]);
  });
});

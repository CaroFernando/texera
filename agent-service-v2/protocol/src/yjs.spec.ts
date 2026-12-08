import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import metadataSample from "./__fixtures__/operator-metadata.sample.json";
import { OperatorMetadataSchema } from "./metadata";
import { newLink, newOperatorFromSchema, newOperatorId } from "./operator-factory";
import type { WorkflowContent } from "./workflow";
import {
  addLink,
  addOperator,
  canonicalJson,
  getWorkflowMaps,
  moveElement,
  patchOperatorProperties,
  readOperator,
  removeLink,
  removeOperator,
  setOperatorField,
  toYType,
  workflowToYDoc,
  yDocToWorkflow,
} from "./yjs";

const metadata = OperatorMetadataSchema.parse(metadataSample);
const schema = (type: string) => metadata.operators.find(o => o.operatorType === type)!;

function sampleContent(): WorkflowContent {
  const csv = newOperatorFromSchema(schema("CSVFileScan"), "a", "students.csv");
  const filter = newOperatorFromSchema(schema("Filter"), "b");
  filter.operatorProperties = { predicates: [{ attribute: "attendance", condition: ">=", value: "0.6" }] };
  return {
    operators: [csv, filter],
    operatorPositions: { [csv.operatorID]: { x: 10, y: 20 }, [filter.operatorID]: { x: 300, y: 20 } },
    links: [
      newLink(
        "l1",
        { operatorID: csv.operatorID, portID: "output-0" },
        { operatorID: filter.operatorID, portID: "input-0" },
      ),
    ],
    commentBoxes: [
      {
        commentBoxID: "commentBox-1",
        comments: [{ content: "why 0.6?", creationTime: "2026-12-01T10:00:00Z", creatorName: "Ana", creatorID: 7 }],
        commentBoxPosition: { x: 5, y: 200 },
        anchoredOperatorID: filter.operatorID,
      },
    ],
    settings: { dataTransferBatchSize: 400, executionMode: "PIPELINED" },
    formBinding: { inputs: [{ id: "f1", operatorID: filter.operatorID, property: "predicates" }] },
  };
}

describe("workflowToYDoc / yDocToWorkflow", () => {
  it("round-trips content losslessly (canonical JSON equal)", () => {
    const content = sampleContent();
    expect(canonicalJson(yDocToWorkflow(workflowToYDoc(content)))).toBe(canonicalJson(content));
  });

  it("round-trips through a binary Yjs update (what clients and the server exchange)", () => {
    const content = sampleContent();
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(workflowToYDoc(content)));
    expect(canonicalJson(yDocToWorkflow(copy))).toBe(canonicalJson(content));
  });

  it("uses Texera's Angular encoding: Y.Map operators with Y.Text strings, plain links and positions", () => {
    const content = sampleContent();
    const m = getWorkflowMaps(workflowToYDoc(content));
    const op = m.operators.get(content.operators[0].operatorID)!;
    expect(op).toBeInstanceOf(Y.Map);
    expect(op.get("operatorType")).toBeInstanceOf(Y.Text);
    expect(op.get("inputPorts")).toBeInstanceOf(Y.Array);
    expect(op.get("operatorProperties")).toBeInstanceOf(Y.Map);
    expect(m.links.get("link-l1")).toEqual(content.links[0]);
    expect(m.positions.get(content.operators[0].operatorID)).toEqual({ x: 10, y: 20 });
    expect(m.contentMeta.get("settings")).toEqual(content.settings);
  });

  it("handles empty / minimal content and falls back to default settings", () => {
    const doc = workflowToYDoc({
      operators: [],
      operatorPositions: {},
      links: [],
      commentBoxes: [],
    } as unknown as WorkflowContent);
    const out = yDocToWorkflow(doc);
    expect(out).toEqual({
      operators: [],
      operatorPositions: {},
      links: [],
      commentBoxes: [],
      settings: { dataTransferBatchSize: 400, executionMode: "PIPELINED" },
    });
  });

  it("drops null/undefined array items and undefined fields like the Angular helper", () => {
    const y = toYType({ a: [1, null, "x"], b: undefined, c: null }) as Y.Map<unknown>;
    const doc = new Y.Doc();
    doc.getMap("t").set("v", y);
    expect(y.toJSON()).toEqual({ a: [1, "x"], c: null });
  });

  it("rejects non-plain objects", () => {
    expect(() => toYType(new Date())).toThrow(TypeError);
  });
});

describe("edit helpers", () => {
  it("add / move / remove an operator; removal deletes its links and position", () => {
    const doc = workflowToYDoc(sampleContent());
    const sort = newOperatorFromSchema(schema("Sort"), "c");
    addOperator(doc, sort, { x: 1, y: 2 });
    const filterId = newOperatorId("Filter", "b");
    addLink(
      doc,
      newLink("l2", { operatorID: filterId, portID: "output-0" }, { operatorID: sort.operatorID, portID: "input-0" }),
    );
    moveElement(doc, sort.operatorID, { x: 50, y: 60 });
    expect(yDocToWorkflow(doc).operatorPositions[sort.operatorID]).toEqual({ x: 50, y: 60 });

    removeOperator(doc, filterId);
    const out = yDocToWorkflow(doc);
    expect(out.operators.map(o => o.operatorID)).not.toContain(filterId);
    expect(out.links).toEqual([]);
    expect(out.operatorPositions[filterId]).toBeUndefined();
  });

  it("removeLink removes only that link", () => {
    const doc = workflowToYDoc(sampleContent());
    removeLink(doc, "link-l1");
    removeLink(doc, "missing");
    expect(yDocToWorkflow(doc).links).toEqual([]);
  });

  it("patchOperatorProperties merges concurrent edits to different keys", () => {
    const base = workflowToYDoc(sampleContent());
    const a = new Y.Doc();
    const b = new Y.Doc();
    Y.applyUpdate(a, Y.encodeStateAsUpdate(base));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(base));
    const id = newOperatorId("CSVFileScan", "a");
    patchOperatorProperties(a, id, { fileName: "/data/a.csv" });
    patchOperatorProperties(b, id, { hasHeader: false });
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(readOperator(a, id)!.operatorProperties).toMatchObject({ fileName: "/data/a.csv", hasHeader: false });
    expect(canonicalJson(readOperator(a, id))).toBe(canonicalJson(readOperator(b, id)));
  });

  it("patchOperatorProperties skips equal values (no update emitted) and supports unset", () => {
    const doc = workflowToYDoc(sampleContent());
    const id = newOperatorId("Filter", "b");
    let updates = 0;
    doc.on("update", () => updates++);
    patchOperatorProperties(doc, id, { predicates: [{ attribute: "attendance", condition: ">=", value: "0.6" }] });
    expect(updates).toBe(0);
    patchOperatorProperties(doc, id, {}, ["predicates"]);
    expect(readOperator(doc, id)!.operatorProperties).toEqual({});
  });

  it("setOperatorField edits strings in place and sets booleans; unknown operator throws", () => {
    const doc = workflowToYDoc(sampleContent());
    const id = newOperatorId("Filter", "b");
    const text = getWorkflowMaps(doc).operators.get(id)!.get("customDisplayName");
    setOperatorField(doc, id, "customDisplayName", "Attendance ≥ 60%");
    expect(getWorkflowMaps(doc).operators.get(id)!.get("customDisplayName")).toBe(text); // same Y.Text instance
    setOperatorField(doc, id, "isDisabled", true);
    expect(readOperator(doc, id)).toMatchObject({ customDisplayName: "Attendance ≥ 60%", isDisabled: true });
    expect(() => setOperatorField(doc, "nope", "isDisabled", true)).toThrow();
    expect(() => patchOperatorProperties(doc, "nope", {})).toThrow();
  });

  it("passes the origin to the transaction", () => {
    const doc = workflowToYDoc(sampleContent());
    const origins: unknown[] = [];
    doc.on("afterTransaction", tr => origins.push(tr.origin));
    const origin = { kind: "user", uid: 1 };
    moveElement(doc, newOperatorId("Filter", "b"), { x: 0, y: 0 }, origin);
    expect(origins).toEqual([origin]);
  });
});

describe("newOperatorFromSchema", () => {
  it("builds a Texera-shaped operator with ports and schema defaults", () => {
    const op = newOperatorFromSchema(schema("CSVFileScan"), "u1");
    expect(op.operatorID).toBe("CSVFileScan-operator-u1");
    expect(op.inputPorts).toEqual([]);
    expect(op.outputPorts.map(p => p.portID)).toEqual(["output-0"]);
    expect(op.customDisplayName).toBe(schema("CSVFileScan").additionalMetadata.userFriendlyName);
    expect(op.operatorVersion).toBe(schema("CSVFileScan").operatorVersion);
    expect(Object.keys(op.operatorProperties).length).toBeGreaterThan(0); // e.g. fileEncoding, hasHeader defaults
  });

  it("gives two-input operators input-0 and input-1", () => {
    expect(newOperatorFromSchema(schema("HashJoin"), "j").inputPorts.map(p => p.portID)).toEqual([
      "input-0",
      "input-1",
    ]);
  });
});

describe("yDocToWorkflow with malformed client data", () => {
  it("skips entries that are not well-formed instead of throwing", () => {
    const doc = workflowToYDoc(sampleContent());
    const m = getWorkflowMaps(doc);
    m.operators.set("junk", "nope" as never);
    m.operators.set("wrong-id", toYType({ operatorID: "other" }) as never);
    m.commentBoxes.set("box", null as never);
    m.links.set("l", 1 as never);
    const out = yDocToWorkflow(doc);
    expect(out.operators.map(o => o.operatorID).sort()).toEqual(
      sampleContent()
        .operators.map(o => o.operatorID)
        .sort(),
    );
    expect(out.links).toHaveLength(1);
    expect(out.commentBoxes).toHaveLength(1);
  });
});

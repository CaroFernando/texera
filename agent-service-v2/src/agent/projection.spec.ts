import { describe, expect, it } from "vitest";
import type { ToolSet } from "ai";
import { DEFAULT_AUTONOMY, type OperatorSchema } from "@texera-v2/protocol";
import projection from "./fixtures/projection-operator.json";
import { createMetadataService } from "../texera/metadata";
import { Draft } from "./draft";
import { createEditTools } from "./edit-tools";
import { CATALOG_FIXTURE, fakeProposalPort, operator, workflow } from "./fixtures";
import { dropPlaceholders, validateValues } from "./values";

/** The real Projection operator (copied from the catalog): isDrop required, attributes are {originalAttribute, alias?}. */
const PROJECTION = projection as unknown as OperatorSchema;

function setup() {
  const catalog = createMetadataService("http://texera.test", {
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({ operators: [...CATALOG_FIXTURE.operators, PROJECTION], groups: [] }),
      )) as typeof fetch,
  });
  const draft = new Draft(workflow([operator("filter-1", "Filter", { predicate: "a > 1" })]));
  const kit = createEditTools({
    wid: 7,
    turnId: "t1",
    agentName: "Texera",
    draft,
    catalog,
    settings: DEFAULT_AUTONOMY,
    requesterCanWrite: true,
    port: fakeProposalPort().port,
  });
  const run = (name: string, input: unknown) =>
    ((kit.tools as ToolSet)[name].execute as unknown as (i: unknown, o: unknown) => Promise<Record<string, unknown>>)(
      input,
      {
        toolCallId: "call",
        messages: [],
        context: {},
      },
    );
  return { draft, run };
}

describe("Projection proposals", () => {
  it("two projections chained in one turn both succeed, with valid attribute lists and their links", async () => {
    const s = setup();
    const first = await s.run("addOperator", {
      operatorType: "Projection",
      after: "filter-1",
      properties: { isDrop: false, attributes: [{ originalAttribute: "name" }, { originalAttribute: "attendance" }] },
      rationale: "keep name and attendance",
    });
    expect(first.ok).toBe(true);
    const second = await s.run("addOperator", {
      operatorType: "Projection",
      after: first.operatorId,
      properties: { isDrop: false, attributes: [{ originalAttribute: "attendance" }] },
      rationale: "keep only attendance",
    });
    expect(second).toMatchObject({ ok: true, linked: true });

    const ops = s.draft.view().operators.filter(o => o.operatorType === "Projection");
    expect(ops.map(o => o.operatorProperties.attributes)).toEqual([
      [{ originalAttribute: "name" }, { originalAttribute: "attendance" }],
      [{ originalAttribute: "attendance" }],
    ]);
    expect(s.draft.commands.map(c => c.op)).toEqual(["addOperator", "addLink", "addOperator", "addLink"]);
    expect(s.draft.view().links).toHaveLength(2);
  });

  it("an attribute placeholder [{}] is rejected with the shape to use", async () => {
    const s = setup();
    const out = await s.run("addOperator", {
      operatorType: "Projection",
      properties: { isDrop: false, attributes: [{}] },
      rationale: "x",
    });
    expect(out).toEqual({
      error:
        "Invalid value: attributes: each item needs originalAttribute (string, Attribute name in the schema); got {}.",
    });
    expect(s.draft.isEmpty()).toBe(true);
  });

  it("a wrong container type says what it must be", async () => {
    const s = setup();
    const out = await s.run("setProperties", { operatorId: "filter-1", set: { predicate: 5 }, rationale: "x" });
    expect(out).toEqual({ error: "Invalid value: predicate must be string; got 5." });
  });

  it("a wrong type inside an array item names the item's field", async () => {
    const s = setup();
    const out = await s.run("addOperator", {
      operatorType: "Projection",
      properties: { isDrop: false, attributes: [{ originalAttribute: "name", alias: 5 }] },
      rationale: "x",
    });
    expect(out).toEqual({ error: "Invalid value: attributes.0.alias must be string; got 5." });
  });

  it("setProperties on a projection rejects the same placeholder", async () => {
    const s = setup();
    const added = (await s.run("addOperator", {
      operatorType: "Projection",
      properties: { isDrop: false, attributes: [{ originalAttribute: "name" }] },
      rationale: "x",
    })) as { operatorId: string };
    const out = await s.run("setProperties", {
      operatorId: added.operatorId,
      set: { attributes: [{}] },
      rationale: "fix",
    });
    expect(String(out.error)).toContain("each item needs originalAttribute");
  });

  it("validateValues accepts the real shape", () => {
    expect(validateValues(PROJECTION, { isDrop: true, attributes: [{ originalAttribute: "x", alias: "y" }] })).toEqual(
      [],
    );
  });

  it("schema defaults that are empty placeholders are dropped, input values are not touched", () => {
    expect(dropPlaceholders({ a: [{}, { k: 1 }], b: 2 })).toEqual({ values: { a: [{ k: 1 }], b: 2 }, dropped: ["a"] });
  });
});

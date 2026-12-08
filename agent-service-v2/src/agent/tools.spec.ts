import { describe, expect, it } from "vitest";
import type { ToolSet } from "ai";
import { createMemoryChangeStore } from "../ledger/store";
import { createMetadataService } from "../texera/metadata";
import { CATALOG_FIXTURE, operator, workflow } from "./fixtures";
import { createToolkit } from "./tools";

const options = { toolCallId: "call", messages: [] as never[], context: {} };

type Runner = (name: string, input: unknown) => Promise<Record<string, unknown>>;

function setup(content = workflow([operator("op-1", "Filter", { predicate: "a > 1" })])) {
  const ledger = createMemoryChangeStore();
  const catalog = createMetadataService("http://texera.test", {
    fetchImpl: (async () => new Response(JSON.stringify(CATALOG_FIXTURE))) as typeof fetch,
  });
  const toolkit = createToolkit({ wid: 7, workflow: async () => content, catalog, ledger });
  const run: Runner = async (name, input) => {
    const tool = (toolkit.tools as ToolSet)[name];
    return (await tool.execute!(input as never, options)) as Record<string, unknown>;
  };
  return { ledger, toolkit, run };
}

describe("read-only tools", () => {
  it("getWorkflow returns the outline", async () => {
    const { run } = setup();
    const out = await run("getWorkflow", {});
    expect(String(out.outline)).toContain("[op-1] Filter");
  });

  it("getOperator returns the operator, and an error object for an unknown id", async () => {
    const { run } = setup();
    const found = await run("getOperator", { operatorId: "op-1" });
    expect(found.operator).toMatchObject({ operatorId: "op-1", type: "Filter", name: "Filter", disabled: false });
    expect(found.operator).toMatchObject({ settings: "predicate=a > 1" });

    const missing = await run("getOperator", { operatorId: "nope" });
    expect(missing.error).toContain("nope");
    expect(missing.operator).toBeUndefined();
  });

  it("searchOperators finds catalog entries", async () => {
    const { run } = setup();
    const out = await run("searchOperators", { query: "python" });
    expect((out.matches as { operatorType: string }[]).map(m => m.operatorType)).toEqual(["PythonUDF"]);
  });

  it("getOperatorSchema returns the schema, and an error object for an unknown type", async () => {
    const { run } = setup();
    const out = await run("getOperatorSchema", { operatorType: "Filter" });
    expect(out).toMatchObject({ operatorType: "Filter", name: "Filter", inputPorts: ["input"] });
    expect(String(out.jsonSchema)).toContain("predicate");
    expect((await run("getOperatorSchema", { operatorType: "Nope" })).error).toContain("Unknown operator type");
  });

  it("getRecentChanges lists edits with authors and leaves out moves", async () => {
    const { ledger, run } = setup();
    const at = new Date("2026-12-01T10:00:00Z");
    await ledger.insert({
      wid: 7,
      authorKind: "user",
      authorUid: 1,
      authorName: "Ana",
      op: "setProperties",
      entityId: "op-1",
      before: { predicate: "a > 1" },
      after: { predicate: "a > 2" },
      createdAt: at,
      updatedAt: at,
    });
    await ledger.insert({
      wid: 7,
      authorKind: "user",
      authorUid: 1,
      authorName: "Ana",
      op: "moveOperator",
      entityId: "op-1",
      before: { x: 0, y: 0 },
      after: { x: 1, y: 1 },
      createdAt: at,
      updatedAt: at,
    });
    const out = await run("getRecentChanges", { limit: 10 });
    const changes = out.changes as { summary: string }[];
    expect(changes).toHaveLength(1);
    expect(changes[0].summary).toBe('Ana changed Filter predicate: "a > 1" → "a > 2"');
  });

  it("turns a missing workflow into an error object instead of throwing", async () => {
    const ledger = createMemoryChangeStore();
    const catalog = createMetadataService("http://texera.test", {
      fetchImpl: (async () => new Response("nope", { status: 500 })) as typeof fetch,
    });
    const toolkit = createToolkit({
      wid: 7,
      workflow: async () => {
        throw new Error("Texera unreachable");
      },
      catalog,
      ledger,
    });
    const tool = (toolkit.tools as ToolSet).getWorkflow;
    expect(await tool.execute!({} as never, options)).toEqual({ error: "Texera unreachable" });
  });
});

describe("step labels", () => {
  it("describes a call while it runs and the result once it is done", () => {
    const { toolkit } = setup();
    expect(toolkit.describeCall("getOperator", { operatorId: "op-1" })).toEqual({
      label: "Looking at operator op-1",
      operatorIds: ["op-1"],
    });
    expect(
      toolkit.describeResult(
        "getOperator",
        { operatorId: "op-1" },
        { operator: { operatorId: "op-1", name: "Filter" } },
      ),
    ).toEqual({ label: "Looked at Filter", operatorIds: ["op-1"] });
    expect(toolkit.describeCall("searchOperators", { query: "sort" }).label).toBe('Searching operators for "sort"');
    expect(toolkit.describeResult("searchOperators", { query: "sort" }, { matches: [{}, {}] }).label).toBe(
      'Searched operators for "sort" (2 found)',
    );
    expect(toolkit.describeResult("getWorkflow", {}, { outline: "x" }).label).toBe("Read the workflow");
    expect(toolkit.describeResult("getOperator", { operatorId: "zz" }, { error: "No operator" }).label).toBe(
      "Could not read that operator",
    );
    expect(
      toolkit.describeResult("getOperator", { operatorId: "zz" }, { error: "sk-secret123 leaked" }).label,
    ).not.toContain("sk-secret123");
  });
});

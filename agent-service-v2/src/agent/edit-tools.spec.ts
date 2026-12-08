import { describe, expect, it } from "vitest";
import type { ToolSet } from "ai";
import {
  DEFAULT_AUTONOMY,
  type AutonomySettings,
  type WorkflowContent,
  type OperatorPredicate,
} from "@texera-v2/protocol";
import { createMetadataService } from "../texera/metadata";
import { Draft } from "./draft";
import { CATALOG_FIXTURE, fakeProposalPort, operator, workflow } from "./fixtures";
import { createEditTools, NEIGHBOUR_DX, NEIGHBOUR_DY, placementAfter } from "./edit-tools";

const options = { toolCallId: "call", messages: [] as never[], context: {} };

function setup(
  opts: { content?: WorkflowContent; settings?: Partial<AutonomySettings>; requesterCanWrite?: boolean } = {},
) {
  const content =
    opts.content ??
    workflow([operator("op-1", "Filter", { predicate: "a > 1" }), operator("op-2", "Filter", { predicate: "b > 1" })]);
  const draft = new Draft(content);
  const fake = fakeProposalPort(opts.settings);
  const catalog = createMetadataService("http://texera.test", {
    fetchImpl: (async () => new Response(JSON.stringify(CATALOG_FIXTURE))) as typeof fetch,
  });
  const kit = createEditTools({
    wid: 7,
    turnId: "t1",
    agentName: "Texera",
    draft,
    catalog,
    settings: { ...DEFAULT_AUTONOMY, ...opts.settings },
    requesterCanWrite: opts.requesterCanWrite ?? true,
    port: fake.port,
  });
  const run = async (name: string, input: unknown): Promise<Record<string, unknown>> => {
    const tool = (kit.tools as ToolSet)[name];
    return (await tool.execute!(input as never, options)) as Record<string, unknown>;
  };
  const opById = (id: string): OperatorPredicate | undefined => draft.view().operators.find(o => o.operatorID === id);
  return { draft, fake, kit, run, opById };
}

describe("placementAfter", () => {
  const content = workflow([operator("a"), operator("b")]);
  content.operatorPositions = { a: { x: 100, y: 50 }, b: { x: 400, y: 200 } };

  it("places right of the anchor, offset down for each neighbour already placed there", () => {
    expect(placementAfter(content, { operatorID: "a" }, 0)).toEqual({ x: 100 + NEIGHBOUR_DX, y: 50 });
    expect(placementAfter(content, { operatorID: "a" }, 2)).toEqual({
      x: 100 + NEIGHBOUR_DX,
      y: 50 + 2 * NEIGHBOUR_DY,
    });
  });

  it("without an anchor, places right of the right-most operator", () => {
    expect(placementAfter(content, null, 0)).toEqual({ x: 400 + NEIGHBOUR_DX, y: 200 });
    expect(placementAfter(workflow([]), null, 0)).toEqual({ x: 0, y: 0 });
  });
});

describe("addOperator", () => {
  it("adds an operator right of the anchor and links the anchor's first output to its first input", async () => {
    const s = setup();
    const out = await s.run("addOperator", {
      operatorType: "Filter",
      after: "op-1",
      properties: { predicate: "a > 2" },
      rationale: "Keep bigger rows",
    });
    expect(out.ok).toBe(true);
    expect(out.linked).toBe(true);
    const id = out.operatorId as string;
    expect(id.startsWith("Filter-operator-")).toBe(true);
    expect(s.draft.view().operatorPositions[id]).toEqual({ x: 220, y: 0 });
    expect(s.opById(id)?.operatorProperties.predicate).toBe("a > 2");
    expect(s.draft.view().links).toEqual([
      expect.objectContaining({
        source: { operatorID: "op-1", portID: "out0" },
        target: { operatorID: id, portID: "input-0" },
      }),
    ]);
    expect(out.step).toEqual({ label: "Proposed adding Filter", operatorIds: [id] });
  });

  it("offsets a second neighbour of the same anchor downwards", async () => {
    const s = setup();
    await s.run("addOperator", { operatorType: "Filter", after: "op-1", rationale: "first" });
    const second = (await s.run("addOperator", { operatorType: "Filter", after: "op-1", rationale: "second" })) as {
      operatorId: string;
    };
    expect(s.draft.view().operatorPositions[second.operatorId]).toEqual({ x: 220, y: 120 });
  });

  it("without an anchor, places right of the right-most operator and does not link", async () => {
    const s = setup();
    const out = await s.run("addOperator", { operatorType: "Filter", rationale: "standalone" });
    expect(out.linked).toBe(false);
    expect(s.draft.view().operatorPositions[out.operatorId as string]).toEqual({ x: 320, y: 0 });
  });

  it("rejects an unknown operator type", async () => {
    const s = setup();
    expect(await s.run("addOperator", { operatorType: "Nope", rationale: "x" })).toEqual({
      error: "Unknown operator type Nope. Search the catalog for it.",
    });
    expect(s.draft.isEmpty()).toBe(true);
  });

  it("rejects an unknown setting and lists the allowed ones", async () => {
    const s = setup();
    const out = (await s.run("addOperator", { operatorType: "Filter", properties: { foo: 1 }, rationale: "x" })) as {
      error: string;
    };
    expect(out.error).toContain("Unknown setting(s) for Filter: foo");
    expect(out.error).toContain("Allowed settings: predicate");
    expect(s.draft.isEmpty()).toBe(true);
  });

  it("rejects an anchor that is not in the workflow", async () => {
    const s = setup();
    expect(await s.run("addOperator", { operatorType: "Filter", after: "ghost", rationale: "x" })).toEqual({
      error: "No operator ghost in this workflow.",
    });
  });

  it("a UDF needs whyNotNative under prefer-native, and is refused when forbidden", async () => {
    const needed = setup();
    expect(
      ((await needed.run("addOperator", { operatorType: "PythonUDF", rationale: "x" })) as { error: string }).error,
    ).toContain("A UDF needs a reason");
    const ok = setup();
    expect(
      (await ok.run("addOperator", { operatorType: "PythonUDF", whyNotNative: "no native reader", rationale: "x" })).ok,
    ).toBe(true);
    const forbidden = setup({ settings: { udf: "forbidden" } });
    expect(
      (
        (await forbidden.run("addOperator", { operatorType: "PythonUDF", whyNotNative: "x", rationale: "x" })) as {
          error: string;
        }
      ).error,
    ).toContain("forbidden");
  });
});

describe("setProperties", () => {
  it("proposes a setting change, takes a turn lock on the operator and updates the draft view", async () => {
    const s = setup();
    const out = await s.run("setProperties", {
      operatorId: "op-1",
      set: { predicate: "a > 5" },
      rationale: "stricter",
    });
    expect(out).toEqual({ ok: true, step: { label: "Proposed changing Filter", operatorIds: ["op-1"] } });
    expect(s.opById("op-1")?.operatorProperties.predicate).toBe("a > 5");
    expect(s.fake.locks.get("op-1")?.turnId).toBe("t1");
  });

  it("rejects keys the operator's schema does not have, listing the allowed ones", async () => {
    const s = setup();
    const out = (await s.run("setProperties", { operatorId: "op-1", set: { colour: "red" }, rationale: "x" })) as {
      error: string;
    };
    expect(out.error).toBe("Unknown setting(s) for Filter: colour. Allowed settings: predicate.");
    expect(s.draft.isEmpty()).toBe(true);
    expect(s.fake.locks.size).toBe(0);
  });

  it("rejects an unknown operator", async () => {
    const s = setup();
    expect(await s.run("setProperties", { operatorId: "ghost", set: {}, rationale: "x" })).toEqual({
      error: "No operator ghost in this workflow.",
    });
  });

  it("a lock held by another turn is a tool error that names the holder", async () => {
    const s = setup();
    await s.fake.port.acquireTurnLocks(7, ["op-1"], { turnId: "other", agentName: "Ben" });
    const out = (await s.run("setProperties", { operatorId: "op-1", set: { predicate: "x" }, rationale: "x" })) as {
      error: string;
    };
    expect(out.error).toBe("Filter is locked by another turn by Ben. Work around it, or tell the user it is held.");
    expect(s.opById("op-1")?.operatorProperties.predicate).toBe("a > 1");
  });
});

describe("other edit tools", () => {
  it("removeOperator, renameOperator and setDisabled propose changes and lock the operator", async () => {
    const s = setup();
    expect(
      (await s.run("renameOperator", { operatorId: "op-1", displayName: "Big rows", rationale: "clearer" })).ok,
    ).toBe(true);
    expect(s.opById("op-1")?.customDisplayName).toBe("Big rows");
    expect(
      (await s.run("setDisabled", { operatorId: "op-2", disabled: true, rationale: "skip for now" })).step,
    ).toEqual({
      label: "Proposed disabling Filter",
      operatorIds: ["op-2"],
    });
    expect((await s.run("removeOperator", { operatorId: "op-2", rationale: "not needed" })).ok).toBe(true);
    expect(s.opById("op-2")).toBeUndefined();
    expect([...s.fake.locks.keys()].sort()).toEqual(["op-1", "op-2"]);
  });

  it("addLink defaults to the first output and the first free input, and refuses a full target", async () => {
    const s = setup();
    const first = (await s.run("addLink", { fromOperatorId: "op-1", toOperatorId: "op-2", rationale: "chain" })) as {
      ok: boolean;
    };
    expect(first.ok).toBe(true);
    expect(s.draft.view().links[0].target).toEqual({ operatorID: "op-2", portID: "in0" });
    const again = (await s.run("addLink", { fromOperatorId: "op-1", toOperatorId: "op-2", rationale: "again" })) as {
      error: string;
    };
    expect(again.error).toBe("Filter has no free input port.");
  });

  it("addLink reports an explicit bad port through the draft's validation", async () => {
    const s = setup();
    expect(
      await s.run("addLink", { fromOperatorId: "op-1", fromPort: "out9", toOperatorId: "op-2", rationale: "x" }),
    ).toEqual({ error: "operator op-1 has no port out9" });
  });

  it("removeLink removes a link by id and refuses an unknown one", async () => {
    const content = workflow([operator("op-1"), operator("op-2")]);
    content.links = [
      { linkID: "l1", source: { operatorID: "op-1", portID: "out0" }, target: { operatorID: "op-2", portID: "in0" } },
    ];
    const s = setup({ content });
    expect((await s.run("removeLink", { linkId: "l1", rationale: "unhook" })).ok).toBe(true);
    expect(s.draft.view().links).toEqual([]);
    expect(await s.run("removeLink", { linkId: "l1", rationale: "again" })).toEqual({
      error: "No link l1 in this workflow.",
    });
  });

  it("annotate adds a note without a lock", async () => {
    const s = setup();
    expect(
      (await s.run("annotate", { operatorId: "op-1", text: "Keeps big rows", rationale: "explains" })).step,
    ).toEqual({
      label: "Noted on Filter",
      operatorIds: ["op-1"],
    });
    expect(s.draft.commands.map(c => c.op)).toEqual(["annotate"]);
    expect(s.fake.locks.size).toBe(0);
  });

  it("describeProposal sets the draft title", async () => {
    const s = setup();
    await s.run("describeProposal", { title: "Tighten the filter" });
    expect(s.draft.title).toBe("Tighten the filter");
  });

  it("read-only requesters cannot edit when the workflow does not allow it", async () => {
    const s = setup({ requesterCanWrite: false, settings: { readOnlyUsersCanTrigger: { edit: false, run: false } } });
    expect(await s.run("renameOperator", { operatorId: "op-1", displayName: "x", rationale: "x" })).toEqual({
      error: "Edits are not allowed for read-only users in this workflow.",
    });
  });

  it("addLink and removeLink fail naming the holder when an endpoint is locked by another turn", async () => {
    const content = workflow([operator("op-1"), operator("op-2"), operator("op-3")]);
    content.links = [
      { linkID: "l1", source: { operatorID: "op-1", portID: "out0" }, target: { operatorID: "op-2", portID: "in0" } },
    ];
    const s = setup({ content });
    await s.fake.port.acquireTurnLocks(7, ["op-2"], { turnId: "other", agentName: "Ben" });

    const add = (await s.run("addLink", { fromOperatorId: "op-2", toOperatorId: "op-3", rationale: "x" })) as {
      error: string;
    };
    expect(add.error).toBe("Filter is locked by another turn by Ben. Work around it, or tell the user it is held.");
    const remove = (await s.run("removeLink", { linkId: "l1", rationale: "x" })) as { error: string };
    expect(remove.error).toContain("locked by another turn by Ben");
    expect(s.draft.isEmpty()).toBe(true);
    expect(s.fake.locks.get("op-2")?.turnId).toBe("other");
  });

  it("addLink and removeLink are fine on operators this turn holds, and take no locks themselves", async () => {
    const content = workflow([operator("op-1"), operator("op-2"), operator("op-3")]);
    content.links = [
      { linkID: "l1", source: { operatorID: "op-1", portID: "out0" }, target: { operatorID: "op-2", portID: "in0" } },
    ];
    const s = setup({ content });
    await s.run("setProperties", { operatorId: "op-2", set: { predicate: "z" }, rationale: "own lock" });
    expect((await s.run("removeLink", { linkId: "l1", rationale: "unhook" })).ok).toBe(true);
    expect((await s.run("addLink", { fromOperatorId: "op-1", toOperatorId: "op-3", rationale: "wire" })).ok).toBe(true);
    expect([...s.fake.locks.keys()]).toEqual(["op-2"]);
    expect(s.fake.locks.get("op-2")?.turnId).toBe("t1");
  });

  it("a link touching a proposal-locked operator is refused naming the proposal", async () => {
    const content = workflow([operator("op-1"), operator("op-2")]);
    const s = setup({ content });
    s.fake.locks.set("op-1", { turnId: "proposal-9", agentName: "Ana" });
    const out = (await s.run("addLink", { fromOperatorId: "op-1", toOperatorId: "op-2", rationale: "x" })) as {
      error: string;
    };
    expect(out.error).toBe("Filter is locked by another turn by Ana. Work around it, or tell the user it is held.");
  });

  it("setProperties on an existing Python UDF is refused when UDFs are forbidden", async () => {
    const content = workflow([operator("u-1", "PythonUDF", { code: "x" })]);
    const forbidden = setup({ content, settings: { udf: "forbidden" } });
    const out = (await forbidden.run("setProperties", {
      operatorId: "u-1",
      set: { code: "y" },
      rationale: "tweak",
    })) as {
      error: string;
    };
    expect(out.error).toContain("forbidden");
    expect(forbidden.draft.isEmpty()).toBe(true);
    const allowed = setup({ content, settings: { udf: "prefer-native" } });
    expect((await allowed.run("setProperties", { operatorId: "u-1", set: { code: "y" }, rationale: "tweak" })).ok).toBe(
      true,
    );
  });

  it("property values are checked against the schema: a valid value passes, an invalid one is reported in plain words", async () => {
    const s = setup();
    expect(
      (await s.run("setProperties", { operatorId: "op-1", set: { predicate: "a > 5" }, rationale: "ok" })).ok,
    ).toBe(true);
    expect(await s.run("setProperties", { operatorId: "op-1", set: { predicate: 5 }, rationale: "bad" })).toEqual({
      error: "Invalid value: predicate must be string; got 5.",
    });
    expect(
      (
        (await s.run("addOperator", { operatorType: "Filter", properties: { predicate: false }, rationale: "x" })) as {
          error: string;
        }
      ).error,
    ).toBe("Invalid value: predicate must be string; got false.");
  });
});

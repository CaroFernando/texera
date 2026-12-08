import { describe, expect, it } from "vitest";
import { workflowToYDoc } from "@texera-v2/protocol";
import { operator, workflow } from "./fixtures";
import { createWorkflowReader, renderWorkflowOutline, summarizeProperties, PROPERTY_CHARS } from "./workflow-view";

describe("renderWorkflowOutline", () => {
  it("lists operators with ids, types, names, settings and links", () => {
    const content = workflow([
      operator("op-1", "CSVFileScan", { fileName: "data.csv" }),
      { ...operator("op-2", "Filter", { predicate: "a > 1" }), isDisabled: true, customDisplayName: "Big rows" },
    ]);
    content.links = [
      { linkID: "l1", source: { operatorID: "op-1", portID: "out0" }, target: { operatorID: "op-2", portID: "in0" } },
    ];
    const outline = renderWorkflowOutline(content);
    expect(outline).toContain("Workflow: 2 operators, 1 links");
    expect(outline).toContain("- [op-1] CSVFileScan (type CSVFileScan) props: fileName=data.csv");
    expect(outline).toContain("- [op-2] Big rows (type Filter) DISABLED props: predicate=a > 1");
    expect(outline).toContain("- op-1.out0 → op-2.in0");
  });

  it("says when the workflow is empty", () => {
    expect(renderWorkflowOutline(workflow([]))).toContain("(no operators)");
  });

  it("truncates each property value to 200 characters", () => {
    const summary = summarizeProperties({ text: "y".repeat(500), empty: "", none: null });
    expect(summary).toBe(`text=${"y".repeat(PROPERTY_CHARS - 1)}…`);
  });
});

describe("createWorkflowReader", () => {
  it("reads the live room doc when one is loaded", async () => {
    const live = workflow([operator("live-op")]);
    const doc = workflowToYDoc(live);
    let persistedCalls = 0;
    const read = createWorkflowReader({
      liveDoc: wid => (wid === 7 ? doc : undefined),
      persisted: async () => {
        persistedCalls++;
        return workflow([]);
      },
    });
    const content = await read(7, "token");
    expect(content.operators.map(o => o.operatorID)).toEqual(["live-op"]);
    expect(persistedCalls).toBe(0);
  });

  it("falls back to the persisted content when no room is loaded", async () => {
    const read = createWorkflowReader({
      liveDoc: () => undefined,
      persisted: async (wid, token) => {
        expect([wid, token]).toEqual([8, "tok"]);
        return workflow([operator("saved")]);
      },
    });
    expect((await read(8, "tok")).operators[0].operatorID).toBe("saved");
  });
});

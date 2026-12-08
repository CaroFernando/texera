import { describe, expect, it } from "vitest";
import type { OperatorPredicate } from "@texera-v2/protocol";
import { canConnect, toFlowEdges, toFlowNodes } from "./flow-mapping";
import type { WorkflowGraph } from "./use-workflow-graph";

function op(
  id: string,
  opts: {
    type?: string;
    inputs?: string[];
    outputs?: string[];
    multiInput?: string[];
    name?: string;
    disabled?: boolean;
  } = {},
): OperatorPredicate {
  const inputs = opts.inputs ?? ["input-0"];
  const outputs = opts.outputs ?? ["output-0"];
  return {
    operatorID: id,
    operatorType: opts.type ?? "Filter",
    operatorVersion: "1",
    operatorProperties: {},
    inputPorts: inputs.map(portID => ({ portID, disallowMultiInputs: opts.multiInput?.includes(portID) ?? false })),
    outputPorts: outputs.map(portID => ({ portID })),
    showAdvanced: false,
    customDisplayName: opts.name,
    isDisabled: opts.disabled,
  };
}

const graph: WorkflowGraph = {
  operators: [
    op("a", { type: "CSVFileScan", inputs: [], name: "Read sales" }),
    op("b", { multiInput: ["input-0"] }),
    op("c"),
  ],
  links: [
    {
      linkID: "l1",
      source: { operatorID: "a", portID: "output-0" },
      target: { operatorID: "b", portID: "input-0" },
    },
  ],
  positions: { a: { x: 1, y: 2 }, b: { x: 30, y: 40 } },
};

describe("toFlowNodes", () => {
  it("maps operators to operator nodes with positions and display names", () => {
    const nodes = toFlowNodes(graph, { selected: new Set(), remoteSelections: {} });
    expect(nodes.map(n => n.id)).toEqual(["a", "b", "c"]);
    expect(nodes[0]).toMatchObject({
      type: "operator",
      position: { x: 1, y: 2 },
      data: { operatorType: "CSVFileScan", displayName: "Read sales", typeLabel: "CSVFileScan" },
    });
  });

  it("falls back to (0,0) for an operator with no stored position and to the type for the name", () => {
    const nodes = toFlowNodes(graph, { selected: new Set(), remoteSelections: {} });
    expect(nodes[2]!.position).toEqual({ x: 0, y: 0 });
    expect(nodes[2]!.data.displayName).toBe("Filter");
  });

  it("uses typeLabels when given", () => {
    const nodes = toFlowNodes(graph, {
      selected: new Set(),
      remoteSelections: {},
      typeLabels: { CSVFileScan: "File scan" },
    });
    expect(nodes[0]!.data.typeLabel).toBe("File scan");
    expect(nodes[1]!.data.typeLabel).toBe("Filter");
  });

  it("lists port ids for handles and marks disabled operators", () => {
    const g: WorkflowGraph = {
      ...graph,
      operators: [op("d", { inputs: ["input-0", "input-1"], outputs: ["output-0", "output-1"], disabled: true })],
    };
    const [node] = toFlowNodes(g, { selected: new Set(), remoteSelections: {} });
    expect(node!.data.inputPorts).toEqual(["input-0", "input-1"]);
    expect(node!.data.outputPorts).toEqual(["output-0", "output-1"]);
    expect(node!.data.disabled).toBe(true);
  });

  it("marks selected operators and leaves the others unselected", () => {
    const nodes = toFlowNodes(graph, { selected: new Set(["b"]), remoteSelections: {} });
    expect(nodes.map(n => n.selected)).toEqual([false, true, false]);
  });

  it("passes remote selections through per operator", () => {
    const nodes = toFlowNodes(graph, {
      selected: new Set(),
      remoteSelections: { c: [{ name: "Ben", color: "#f00" }] },
    });
    expect(nodes[2]!.data.remoteSelections).toEqual([{ name: "Ben", color: "#f00" }]);
    expect(nodes[0]!.data.remoteSelections).toEqual([]);
  });
});

describe("toFlowEdges", () => {
  it("maps each link to a smoothstep edge with port ids as handles", () => {
    const [edge] = toFlowEdges(graph);
    expect(edge).toMatchObject({
      id: "l1",
      source: "a",
      sourceHandle: "output-0",
      target: "b",
      targetHandle: "input-0",
      type: "smoothstep",
    });
    expect(edge!.markerEnd).toMatchObject({ type: "arrowclosed" });
  });

  it("returns no edges for a graph without links", () => {
    expect(toFlowEdges({ ...graph, links: [] })).toEqual([]);
  });
});

describe("canConnect", () => {
  const ok = { source: "a", sourceHandle: "output-0", target: "c", targetHandle: "input-0" };

  it("accepts a valid new link", () => {
    expect(canConnect(graph, ok)).toEqual({ ok: true });
  });

  it("rejects a self-loop", () => {
    const r = canConnect(graph, { ...ok, target: "a", targetHandle: "input-0" });
    expect(r).toMatchObject({ ok: false });
  });

  it("rejects a missing port handle", () => {
    expect(canConnect(graph, { ...ok, sourceHandle: null })).toMatchObject({ ok: false });
    expect(canConnect(graph, { ...ok, targetHandle: undefined })).toMatchObject({ ok: false });
  });

  it("rejects a port that does not exist on the operator", () => {
    expect(canConnect(graph, { ...ok, sourceHandle: "output-9" })).toMatchObject({ ok: false });
    expect(canConnect(graph, { ...ok, targetHandle: "input-9" })).toMatchObject({ ok: false });
  });

  it("rejects a duplicate of an existing link", () => {
    const dup = { source: "a", sourceHandle: "output-0", target: "b", targetHandle: "input-0" };
    expect(canConnect(graph, dup)).toMatchObject({ ok: false, reason: expect.stringMatching(/already/) });
  });

  it("rejects a second link into a port that accepts only one", () => {
    const g: WorkflowGraph = {
      operators: [op("a"), op("b", { multiInput: ["input-0"] }), op("c")],
      links: [
        {
          linkID: "l1",
          source: { operatorID: "c", portID: "output-0" },
          target: { operatorID: "b", portID: "input-0" },
        },
      ],
      positions: {},
    };
    expect(
      canConnect(g, { source: "a", sourceHandle: "output-0", target: "b", targetHandle: "input-0" }),
    ).toMatchObject({
      ok: false,
    });
  });

  it("allows several links into a port that accepts many", () => {
    const g: WorkflowGraph = {
      operators: [op("a"), op("b"), op("c")],
      links: [
        {
          linkID: "l1",
          source: { operatorID: "c", portID: "output-0" },
          target: { operatorID: "b", portID: "input-0" },
        },
      ],
      positions: {},
    };
    expect(canConnect(g, { source: "a", sourceHandle: "output-0", target: "b", targetHandle: "input-0" })).toEqual({
      ok: true,
    });
  });
});

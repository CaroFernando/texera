import "./test-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { ReactFlow, ReactFlowProvider } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { OperatorNode } from "./OperatorNode";
import type { OperatorNodeData } from "./flow-mapping";

const data: OperatorNodeData = {
  operatorType: "KeywordSearch",
  displayName: "Find tweets",
  typeLabel: "Keyword Search",
  inputPorts: ["input-0"],
  outputPorts: ["output-0", "output-1"],
  disabled: false,
  remoteSelections: [],
};

function renderNode(d: OperatorNodeData, selected = false) {
  return render(
    <ReactFlowProvider>
      <div style={{ width: 400, height: 400 }}>
        <ReactFlow
          nodes={[{ id: "n1", type: "operator", position: { x: 0, y: 0 }, data: d, selected }]}
          edges={[]}
          nodeTypes={{ operator: OperatorNode }}
        />
      </div>
    </ReactFlowProvider>,
  );
}

describe("OperatorNode", () => {
  it("renders the type label, display name and operator icon", () => {
    const { container } = renderNode(data);
    expect(screen.getByText("Keyword Search")).toBeInTheDocument();
    expect(screen.getByText("Find tweets")).toBeInTheDocument();
    const img = container.querySelector("img");
    expect(img).toHaveAttribute("src", "/operator_images/KeywordSearch.png");
  });

  it("renders one target handle per input port and one source handle per output port", () => {
    const { container } = renderNode(data);
    const handles = Array.from(container.querySelectorAll(".react-flow__handle"));
    const targets = handles.filter(h => h.classList.contains("target"));
    const sources = handles.filter(h => h.classList.contains("source"));
    expect(targets.map(h => h.getAttribute("data-handleid"))).toEqual(["input-0"]);
    expect(sources.map(h => h.getAttribute("data-handleid"))).toEqual(["output-0", "output-1"]);
  });

  it("falls back to a generic icon when the operator image fails to load", () => {
    const { container } = renderNode(data);
    const img = container.querySelector("img")!;
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("shows remote selection names", () => {
    renderNode({ ...data, remoteSelections: [{ name: "Ben", color: "#c00" }] });
    expect(screen.getByText("Ben")).toBeInTheDocument();
  });

  it("uses the selected style when selected", () => {
    const { container } = renderNode(data, true);
    expect(container.querySelector(".bg-agent-soft")).not.toBeNull();
  });
});

import "./test-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReactFlow, ReactFlowProvider } from "@xyflow/react";
import type { Annotation } from "@texera-v2/protocol";
import { describe, expect, it, vi } from "vitest";
import { OperatorNode } from "./OperatorNode";
import { annotationsByOperator, type OperatorNodeData } from "./flow-mapping";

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

function annotation(over: Partial<Annotation> = {}): Annotation {
  return {
    id: "an1",
    wid: 1,
    operatorId: "n1",
    kind: "explanation",
    text: "Filters out empty rows",
    author: { kind: "agent", handle: "texera", name: "Texera", turnId: "t1" },
    proposalId: "p1",
    chatId: "chat1",
    messageId: "m1",
    status: "active",
    createdAt: "2026-12-07T00:00:00Z",
    ...over,
  };
}

describe("OperatorNode overlays", () => {
  it("shows a lock badge with the holder in its tooltip", () => {
    renderNode({ ...data, lock: { holderLabel: "proposal #4" } });
    const badge = screen.getByLabelText("Texera is editing this (proposal #4)");
    expect(badge).toHaveAttribute("title", "Texera is editing this (proposal #4)");
  });

  it("has no lock badge when the operator is not locked", () => {
    renderNode(data);
    expect(screen.queryByLabelText(/Texera is editing/)).toBeNull();
  });

  it("renders a ghost with a Proposed tag and a rationale tooltip", () => {
    renderNode({
      ...data,
      ghost: true,
      preview: { kind: "added", rationales: ["Count the rows"], changes: [] },
    });
    expect(screen.getByText("Proposed")).toBeInTheDocument();
    expect(screen.getByText("Count the rows")).toBeInTheDocument();
    expect(screen.getByRole("tooltip", { hidden: true })).toHaveTextContent("Proposed operator");
  });

  it("shows the property diff and rationale for a modified operator", () => {
    renderNode({
      ...data,
      preview: {
        kind: "modified",
        rationales: ["Use the age column"],
        changes: [{ label: "column", before: '"name"', after: '"age"' }],
      },
    });
    expect(screen.getByText("Changed")).toBeInTheDocument();
    const tip = screen.getByRole("tooltip", { hidden: true });
    expect(tip).toHaveTextContent("Use the age column");
    expect(tip).toHaveTextContent("column:");
    expect(screen.getByText('"name"')).toBeInTheDocument();
    expect(screen.getByText('"age"')).toBeInTheDocument();
  });

  it("marks a removed operator as will be removed", () => {
    renderNode({ ...data, preview: { kind: "removed", rationales: ["Unused"], changes: [] } });
    expect(screen.getByText("Will be removed")).toBeInTheDocument();
    expect(screen.getByText("Unused")).toBeInTheDocument();
  });

  it("shows an annotation count marker and opens a popover with the texts", async () => {
    const user = userEvent.setup();
    renderNode({
      ...data,
      annotations: [annotation(), annotation({ id: "an2", kind: "warning", text: "Check the encoding" })],
    });
    const marker = screen.getByLabelText("2 annotations on Find tweets");
    expect(marker).toHaveTextContent("2");
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(marker);
    const dialog = screen.getByLabelText("Annotations on Find tweets");
    expect(dialog).toHaveTextContent("Filters out empty rows");
    expect(dialog).toHaveTextContent("Check the encoding");
    expect(dialog).toHaveTextContent("Texera");
  });

  it("renders annotation text as plain text, not HTML", async () => {
    const user = userEvent.setup();
    const { container } = renderNode({
      ...data,
      annotations: [annotation({ text: "<img src=x onerror=alert(1)>\n<b>bold</b>" })],
    });
    await user.click(screen.getByLabelText("1 annotation on Find tweets"));
    expect(container.querySelector("dialog, [role=dialog] img")).toBeNull();
    expect(container.querySelector("[role=dialog] b")).toBeNull();
    expect(screen.getByText(/<b>bold<\/b>/)).toBeInTheDocument();
  });

  it("calls the open-in-chat and resolve callbacks with the annotation", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onResolve = vi.fn();
    renderNode({
      ...data,
      annotations: [annotation()],
      onOpenAnnotationMessage: onOpen,
      onResolveAnnotation: onResolve,
    });
    await user.click(screen.getByLabelText("1 annotation on Find tweets"));
    await user.click(screen.getByText("Open in chat"));
    await user.click(screen.getByText("Resolve"));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "an1" }));
    expect(onResolve).toHaveBeenCalledWith("an1");
  });

  it("hides the chat and resolve links when no callbacks are given", async () => {
    const user = userEvent.setup();
    renderNode({ ...data, annotations: [annotation()] });
    await user.click(screen.getByLabelText("1 annotation on Find tweets"));
    expect(screen.queryByText("Open in chat")).toBeNull();
    expect(screen.queryByText("Resolve")).toBeNull();
  });

  it("marks draft annotations", async () => {
    const user = userEvent.setup();
    renderNode({ ...data, annotations: [annotation({ status: "draft" })] });
    await user.click(screen.getByLabelText("1 annotation on Find tweets"));
    expect(screen.getByText("Draft")).toBeInTheDocument();
  });
});

describe("annotationsByOperator", () => {
  it("groups live annotations by operator and drops resolved ones", () => {
    const grouped = annotationsByOperator([
      annotation({ id: "a", operatorId: "x" }),
      annotation({ id: "b", operatorId: "x", status: "resolved" }),
      annotation({ id: "c", operatorId: "y", status: "draft" }),
    ]);
    expect(Object.keys(grouped).sort()).toEqual(["x", "y"]);
    expect(grouped.x.map(a => a.id)).toEqual(["a"]);
    expect(grouped.y.map(a => a.id)).toEqual(["c"]);
    expect(annotationsByOperator(undefined)).toEqual({});
  });
});

describe("OperatorNode run stats", () => {
  const run = {
    tone: "completed" as const,
    chip: "1,204 → 87 rows",
    state: "COMPLETED",
    error: null,
    source: "you" as const,
  };

  it("shows the row chip under the label", () => {
    renderNode({ ...data, run });
    expect(screen.getByText("1,204 → 87 rows")).toBeInTheDocument();
  });

  it("colors the border by state", () => {
    const { container } = renderNode({ ...data, run: { ...run, tone: "error", error: null } });
    expect(container.querySelector(".border-err")).not.toBeNull();
  });

  it("shows an error badge whose tooltip holds the error text", () => {
    renderNode({ ...data, run: { ...run, tone: "error", state: "FAILED", error: "divide by zero" } });
    expect(screen.getByLabelText("Error: divide by zero")).toBeInTheDocument();
    expect(screen.getByText("divide by zero")).toBeInTheDocument();
  });

  it("tags agent runs in the chip tooltip", () => {
    renderNode({ ...data, run: { ...run, source: "agent" } });
    expect(screen.getByText("Agent run")).toBeInTheDocument();
  });

  it("omits the agent tag for human runs", () => {
    renderNode({ ...data, run });
    expect(screen.queryByText("Agent run")).toBeNull();
  });

  it("calls onRunToOperator from the run-up-to-here button", async () => {
    const user = userEvent.setup();
    const onRun = vi.fn();
    renderNode({ ...data, onRunToOperator: onRun });
    await user.click(screen.getByLabelText("Run up to Find tweets"));
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it("shows no run-up-to-here button without a handler", () => {
    renderNode(data);
    expect(screen.queryByLabelText(/Run up to/)).toBeNull();
  });

  it("disables run-up-to-here while a run is in flight", () => {
    renderNode({ ...data, onRunToOperator: () => {}, runInFlight: true });
    expect(screen.getByLabelText("Run up to Find tweets")).toBeDisabled();
  });
});

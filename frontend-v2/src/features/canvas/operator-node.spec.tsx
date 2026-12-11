import "./test-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReactFlow, ReactFlowProvider } from "@xyflow/react";
import type { Annotation } from "@texera-v2/protocol";
import { describe, expect, it, vi } from "vitest";
import { OperatorNode } from "./OperatorNode";
import { annotationsByOperator, type OperatorNodeData } from "./flow-mapping";
import type { SuggestionItem } from "./preview-mapping";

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

/** The inline diff block under a modified operator. */
function inlineBlock(): HTMLElement {
  const block = document.querySelector<HTMLElement>('button[aria-label^="Suggested change by"]');
  if (!block) throw new Error("inline diff not rendered");
  return block;
}

function suggestion(over: Partial<SuggestionItem> = {}): SuggestionItem {
  return {
    kind: "added",
    rationales: [],
    changes: [],
    suggestionId: "p1",
    draft: false,
    tag: "#3",
    agentName: "Texera",
    originLabel: null,
    moreCount: 0,
    ...over,
  };
}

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

  it("renders a ghost with its suggested-by label, origin and its reasoning always visible", () => {
    renderNode({
      ...data,
      ghost: true,
      suggestion: suggestion({
        kind: "added",
        rationales: ["Count the rows"],
        originLabel: "from Ana's private chat",
      }),
    });
    expect(screen.getByText("+ suggested by Texera · #3")).toBeInTheDocument();
    expect(screen.getByText("from Ana's private chat")).toBeInTheDocument();
    // Visible without hover: not inside the (hidden) tooltip.
    const reason = screen.getByTestId("suggestion-reason");
    expect(reason).toHaveTextContent("Why: Count the rows");
    expect(reason.closest('[role="tooltip"]')).toBeNull();
    // No property diff for a ghost → no hover card at all.
    expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
  });

  it("shows a drafting tag and a pulse on a live draft ghost", () => {
    const { container } = renderNode({
      ...data,
      ghost: true,
      suggestion: suggestion({ kind: "added", draft: true, tag: "drafting…" }),
    });
    expect(screen.getByText("+ suggested by Texera · drafting…")).toBeInTheDocument();
    expect(container.querySelector(".tx-suggestion-draft")).not.toBeNull();
  });

  it("shows the more-suggestions chip when older suggestions touch the same item", () => {
    renderNode({ ...data, ghost: true, suggestion: suggestion({ kind: "added", moreCount: 2 }) });
    expect(screen.getByText("+2 more suggestions")).toBeInTheDocument();
  });

  it("does not show a more-suggestions chip when nothing else touches the item", () => {
    renderNode({ ...data, ghost: true, suggestion: suggestion({ kind: "added", moreCount: 0 }) });
    expect(screen.queryByText(/more suggestion/)).toBeNull();
  });

  it("shows the property diff inline, always visible, with old and new values", () => {
    renderNode({
      ...data,
      suggestion: suggestion({
        kind: "modified",
        rationales: ["Use the age column"],
        changes: [{ label: "column", before: '"name"', after: '"age"', beforeShort: '"name"', afterShort: '"age"' }],
      }),
    });
    const block = inlineBlock();
    expect(within(block).getByText("column")).toBeInTheDocument();
    expect(within(block).getByText('"name"')).toHaveClass("line-through", "text-err");
    expect(within(block).getByText('"age"')).toHaveClass("text-ok");
    // The reasoning is shown in the inline block, always visible.
    expect(within(block).getByTestId("suggestion-reason")).toHaveTextContent("Why: Use the age column");
  });

  it("truncates long inline values and keeps the full value in the title", () => {
    const long = `"${"x".repeat(80)}"`;
    renderNode({
      ...data,
      suggestion: suggestion({
        kind: "modified",
        changes: [{ label: "expression", before: long, after: '"short"', beforeShort: long, afterShort: '"short"' }],
      }),
    });
    const shown = screen.getByTitle(long);
    expect(shown.textContent?.length).toBeLessThanOrEqual(24);
    expect(shown.textContent?.endsWith("…")).toBe(true);
    expect(screen.getByTitle('"short"')).toHaveTextContent('"short"');
  });

  it("shows the focused short values inline, with the whole values in the titles", () => {
    const before = '[{"attribute":"attendance","sortPreference":"DESC"}]';
    const after = '[{"attribute":"attendance","sortPreference":"ASC"}]';
    renderNode({
      ...data,
      suggestion: suggestion({
        kind: "modified",
        changes: [{ label: "sort", before, after, beforeShort: '…ference":"DESC"}]', afterShort: '…ference":"ASC"}]' }],
      }),
    });
    const block = inlineBlock();
    expect(within(block).getByText('…ference":"DESC"}]')).toHaveAttribute("title", before);
    expect(within(block).getByText('…ference":"ASC"}]')).toHaveAttribute("title", after);
  });

  it("shows at most three inline rows and a +N more changes line", () => {
    renderNode({
      ...data,
      suggestion: suggestion({
        kind: "modified",
        changes: [
          { label: "a", before: "1", after: "2", beforeShort: "1", afterShort: "2" },
          { label: "b", before: "1", after: "2", beforeShort: "1", afterShort: "2" },
          { label: "c", before: "1", after: "2", beforeShort: "1", afterShort: "2" },
          { label: "d", before: "1", after: "2", beforeShort: "1", afterShort: "2" },
          { label: "e", before: "1", after: "2", beforeShort: "1", afterShort: "2" },
        ],
      }),
    });
    const block = inlineBlock();
    expect(within(block).getByText("a")).toBeInTheDocument();
    expect(within(block).getByText("c")).toBeInTheDocument();
    expect(within(block).queryByText("d")).toBeNull();
    expect(within(block).getByText("+2 more changes")).toBeInTheDocument();
  });

  it("opens the suggestion when the inline diff is clicked", () => {
    const onOpen = vi.fn();
    renderNode({
      ...data,
      onOpenSuggestion: onOpen,
      suggestion: suggestion({
        kind: "modified",
        changes: [{ label: "column", before: '"name"', after: '"age"', beforeShort: '"name"', afterShort: '"age"' }],
      }),
    });
    fireEvent.click(inlineBlock());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("opens the suggestion when a ghost is clicked", () => {
    const onOpen = vi.fn();
    const { container } = renderNode({
      ...data,
      ghost: true,
      onOpenSuggestion: onOpen,
      suggestion: suggestion({ kind: "added" }),
    });
    fireEvent.click(container.querySelector(".group") as HTMLElement);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("marks a removed operator as will be removed, with its tag", () => {
    renderNode({
      ...data,
      suggestion: suggestion({ kind: "removed", rationales: ["Unused"], tag: "#5" }),
    });
    expect(screen.getByText("Will be removed")).toBeInTheDocument();
    expect(screen.getByText("#5")).toBeInTheDocument();
    expect(screen.getByTestId("suggestion-reason")).toHaveTextContent("Why: Unused");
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

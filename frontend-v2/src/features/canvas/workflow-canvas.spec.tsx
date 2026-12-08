import "./test-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as Y from "yjs";
import { addLink, addOperator, type OperatorPredicate } from "@texera-v2/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Command } from "@texera-v2/protocol";
import { WorkflowCanvas } from "./WorkflowCanvas";
import type { CanvasSuggestion } from "./preview-mapping";
import { deleteSelection } from "./graph-edits";

const origin = { name: "canvas-test" };

function op(id: string): OperatorPredicate {
  return {
    operatorID: id,
    operatorType: "Filter",
    operatorVersion: "1",
    operatorProperties: {},
    inputPorts: [{ portID: "input-0" }],
    outputPorts: [{ portID: "output-0" }],
    showAdvanced: false,
  };
}

function docWithTwoOperators(): Y.Doc {
  const doc = new Y.Doc();
  addOperator(doc, op("a"), { x: 0, y: 0 }, origin);
  addOperator(doc, op("b"), { x: 200, y: 0 }, origin);
  addLink(
    doc,
    {
      linkID: "l1",
      source: { operatorID: "a", portID: "output-0" },
      target: { operatorID: "b", portID: "input-0" },
    },
    origin,
  );
  return doc;
}

describe("deleteSelection", () => {
  it("removes the operator and every link touching it", () => {
    const doc = docWithTwoOperators();
    deleteSelection(doc, ["a"], [], origin);
    const maps = doc.getMap("operatorIDMap");
    expect([...maps.keys()]).toEqual(["b"]);
    expect(doc.getMap("operatorLinkMap").size).toBe(0);
  });

  it("removes only the given links when no operator is selected", () => {
    const doc = docWithTwoOperators();
    deleteSelection(doc, [], ["l1"], origin);
    expect(doc.getMap("operatorLinkMap").size).toBe(0);
    expect([...doc.getMap("operatorIDMap").keys()].sort()).toEqual(["a", "b"]);
  });

  it("ignores ids that do not exist", () => {
    const doc = docWithTwoOperators();
    expect(() => deleteSelection(doc, ["missing"], ["missing-link"], origin)).not.toThrow();
    expect(doc.getMap("operatorIDMap").size).toBe(2);
  });
});

describe("WorkflowCanvas", () => {
  it("renders one React Flow node per operator in the doc", () => {
    const doc = docWithTwoOperators();
    const { container } = render(
      <WorkflowCanvas doc={doc} origin={origin} selection={[]} onSelectionChange={() => {}} />,
    );
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(2);
  });

  it("deletes the selected operator on Delete and clears the selection", () => {
    const doc = docWithTwoOperators();
    const onSelectionChange = vi.fn();
    render(<WorkflowCanvas doc={doc} origin={origin} selection={["a"]} onSelectionChange={onSelectionChange} />);

    fireEvent.keyDown(window, { key: "Delete" });

    expect([...doc.getMap("operatorIDMap").keys()]).toEqual(["b"]);
    expect(doc.getMap("operatorLinkMap").size).toBe(0);
    expect(onSelectionChange).toHaveBeenCalledWith([]);
  });

  it("does not delete anything in read-only mode", () => {
    const doc = docWithTwoOperators();
    render(<WorkflowCanvas doc={doc} origin={origin} readOnly selection={["a"]} onSelectionChange={() => {}} />);
    fireEvent.keyDown(window, { key: "Delete" });
    expect(doc.getMap("operatorIDMap").size).toBe(2);
  });
});

const suggestion = (id: string, commands: Command[], over: Partial<CanvasSuggestion> = {}): CanvasSuggestion => ({
  id,
  kind: "proposal",
  number: 1,
  agentName: "Texera",
  originLabel: null,
  commands,
  createdAt: "2026-12-07T10:00:00Z",
  ...over,
});

describe("WorkflowCanvas suggestions overlay", () => {
  const addCount: Command[] = [
    {
      id: "c1",
      op: "addOperator",
      operator: op("c"),
      position: { x: 400, y: 0 },
      rationale: "Count the rows",
    },
  ];

  it("draws suggested operators as ghosts without writing to the doc or needing a click", () => {
    const doc = docWithTwoOperators();
    const { container } = render(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[suggestion("p1", addCount, { number: 1 })]}
      />,
    );
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(3);
    expect(screen.getByText("+ suggested by Texera · #1")).toBeInTheDocument();
    expect(screen.getByText("Count the rows")).toBeInTheDocument();
    expect(doc.getMap("operatorIDMap").size).toBe(2);
  });

  it("draws no suggestions when hidden, but still draws locks", () => {
    render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[suggestion("p1", addCount)]}
        hideSuggestions
        locks={{ a: { holderLabel: "proposal #4" } }}
      />,
    );
    expect(screen.queryByText(/suggested by/)).toBeNull();
    expect(screen.getByLabelText("Texera is editing this (proposal #4)")).toBeInTheDocument();
  });

  it("opens the suggestion when a ghost is clicked", () => {
    const onOpen = vi.fn();
    render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[suggestion("p1", addCount)]}
        onOpenSuggestion={onOpen}
      />,
    );
    fireEvent.click(document.querySelector('.react-flow__node[data-id="c"] .group') as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith("p1");
  });

  it("draws the removed operator with its tag while it stays in the doc", () => {
    const doc = docWithTwoOperators();
    render(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[suggestion("p1", [{ id: "c1", op: "removeOperator", operatorId: "b", rationale: "Unused" }])]}
      />,
    );
    expect(screen.getByText("Will be removed")).toBeInTheDocument();
    expect(doc.getMap("operatorIDMap").size).toBe(2);
  });

  it("dims the items outside the focused suggestion and exits focus on Escape", () => {
    const onExit = vi.fn();
    const { container } = render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[suggestion("p1", addCount)]}
        focusSuggestionId="p1"
        onExitFocus={onExit}
      />,
    );
    const dimmed = (id: string) =>
      (container.querySelector(`.react-flow__node[data-id="${id}"] > div`) as HTMLElement).style.opacity;
    expect(dimmed("a")).toBe("0.25");
    expect(dimmed("b")).toBe("0.25");
    expect(dimmed("c")).toBe("");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("does not dim anything when nothing is focused", () => {
    const { container } = render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[suggestion("p1", addCount)]}
      />,
    );
    const a = container.querySelector('.react-flow__node[data-id="a"] > div') as HTMLElement;
    expect(a.style.opacity).toBe("");
  });

  it("shows annotation markers for live operators only", () => {
    const doc = docWithTwoOperators();
    render(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        annotations={[
          {
            id: "an1",
            wid: 1,
            operatorId: "a",
            kind: "note",
            text: "Look here",
            author: { kind: "user", uid: 1, name: "Ana" },
            proposalId: null,
            chatId: null,
            messageId: null,
            status: "active",
            createdAt: "2026-12-07T00:00:00Z",
          },
        ]}
      />,
    );
    expect(screen.getByLabelText("1 annotation on Filter")).toBeInTheDocument();
  });
});

describe("WorkflowCanvas locks", () => {
  const locks = { a: { holderLabel: "proposal #4" } };

  it("shows a lock badge on a locked operator", () => {
    render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        locks={locks}
      />,
    );
    expect(screen.getByLabelText("Texera is editing this (proposal #4)")).toBeInTheDocument();
  });

  it("does not delete a locked operator on Delete", () => {
    const doc = docWithTwoOperators();
    const onSelectionChange = vi.fn();
    render(
      <WorkflowCanvas
        doc={doc}
        origin={origin}
        selection={["a"]}
        onSelectionChange={onSelectionChange}
        locks={locks}
      />,
    );
    fireEvent.keyDown(window, { key: "Delete" });
    expect([...doc.getMap("operatorIDMap").keys()].sort()).toEqual(["a", "b"]);
    expect(doc.getMap("operatorLinkMap").size).toBe(1);
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it("still deletes an unlocked operator that is not linked to a locked one", () => {
    const doc = docWithTwoOperators();
    addOperator(doc, op("c"), { x: 400, y: 0 }, origin);
    render(<WorkflowCanvas doc={doc} origin={origin} selection={["c"]} onSelectionChange={() => {}} locks={locks} />);
    fireEvent.keyDown(window, { key: "Delete" });
    expect([...doc.getMap("operatorIDMap").keys()].sort()).toEqual(["a", "b"]);
  });

  it("keeps the link to a locked operator when its other end is deleted", () => {
    const doc = docWithTwoOperators();
    addOperator(doc, op("c"), { x: 400, y: 0 }, origin);
    addLink(
      doc,
      {
        linkID: "l2",
        source: { operatorID: "c", portID: "output-0" },
        target: { operatorID: "a", portID: "input-0" },
      },
      origin,
    );
    render(<WorkflowCanvas doc={doc} origin={origin} selection={["c"]} onSelectionChange={() => {}} locks={locks} />);
    fireEvent.keyDown(window, { key: "Delete" });
    expect(doc.getMap("operatorIDMap").has("c")).toBe(true);
    expect(doc.getMap("operatorLinkMap").has("l2")).toBe(true);
  });
});

describe("WorkflowCanvas run stats", () => {
  const stats = {
    a: { state: "COMPLETED", rowsIn: 0, rowsOut: 1204, source: "you" as const },
    b: { state: "COMPLETED", rowsIn: 1204, rowsOut: 87, source: "agent" as const },
  };

  it("shows the row chip per operator", () => {
    render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        runStats={stats}
      />,
    );
    expect(screen.getByText("0 → 1,204 rows")).toBeInTheDocument();
    expect(screen.getByText("1,204 → 87 rows")).toBeInTheDocument();
  });

  it("calls onRunToOperator with the operator id", async () => {
    const onRun = vi.fn();
    const user = userEvent.setup();
    render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        onRunToOperator={onRun}
      />,
    );
    await user.click(screen.getAllByLabelText(/Run up to/)[1]);
    expect(onRun).toHaveBeenCalledWith("b");
  });
});

describe("WorkflowCanvas ghost measurement", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows a ghost once its size is reported and passed back (controlled nodes stay hidden without it)", async () => {
    // jsdom has no layout: report every observed node as 180x150 so React Flow measures the ghosts.
    class ReportingObserver {
      private readonly cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        setTimeout(
          () => this.cb([{ target, contentRect: { width: 180, height: 150 } } as ResizeObserverEntry], this),
          0,
        );
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ReportingObserver);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(180);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(150);

    const { container } = render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[
          suggestion("p1", [
            { id: "c1", op: "addOperator", operator: op("c"), position: { x: 400, y: 0 }, rationale: "Count" },
          ]),
        ]}
      />,
    );
    const ghost = container.querySelector('.react-flow__node[data-id="c"]') as HTMLElement;
    await waitFor(() => expect(ghost.style.visibility).toBe("visible"));
  });
});

describe("WorkflowCanvas suggestion placement", () => {
  it("renders a ghost placed on an existing operator at a non-overlapping position", () => {
    const { container } = render(
      <WorkflowCanvas
        doc={docWithTwoOperators()}
        origin={origin}
        selection={[]}
        onSelectionChange={() => {}}
        suggestions={[
          suggestion("p1", [
            { id: "c1", op: "addOperator", operator: op("c"), position: { x: 0, y: 0 }, rationale: "Count" },
          ]),
        ]}
      />,
    );
    const ghost = screen.getByText("Count").closest(".react-flow__node") as HTMLElement;
    const transform = ghost.style.transform; // "translate(Xpx,Ypx)"
    const [x, y] = transform.match(/-?\d+(\.\d+)?/g)!.map(Number);
    // Node "a" sits at (0,0) and "b" at (200,0): the ghost must clear both.
    expect(Math.abs(x - 0) >= 180 || Math.abs(y - 0) >= 150).toBe(true);
    expect(Math.abs(x - 200) >= 180 || Math.abs(y - 0) >= 150).toBe(true);
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(3);
  });
});

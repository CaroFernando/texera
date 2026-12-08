import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ConsoleMessage, ResultPage, RunResult, WorkflowFatalError } from "@texera-v2/protocol";
import { ResultsPanel, type ResultsPanelProps } from "./ResultsPanel";

const OPERATORS = [
  { id: "op-csv", label: "CSV File Scan" },
  { id: "op-filter", label: "Filter" },
];

const PAGE: ResultPage = {
  table: [
    { name: "Ada", n: 1 },
    { name: "Grace", n: 2 },
  ],
  schema: [
    { attributeName: "name", attributeType: "string" },
    { attributeName: "n", attributeType: "integer" },
  ],
  rowCount: 1204,
};

function renderPanel(overrides: Partial<ResultsPanelProps> = {}) {
  const props: ResultsPanelProps = {
    open: true,
    onToggle: vi.fn(),
    operators: OPERATORS,
    activeOperatorId: "op-csv",
    onSelectOperator: vi.fn(),
    page: PAGE,
    pageIndex: 1,
    pageSize: 20,
    totalRows: 1204,
    onPage: vi.fn(),
    loading: false,
    console: [],
    errors: [],
    ...overrides,
  };
  render(<ResultsPanel {...props} />);
  return props;
}

describe("ResultsPanel", () => {
  it("shows only the toggle when closed", async () => {
    const user = userEvent.setup();
    const props = renderPanel({ open: false });
    const toggle = screen.getByRole("button", { name: "Results" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("tablist")).toBeNull();
    await user.click(toggle);
    expect(props.onToggle).toHaveBeenCalled();
  });

  it("renders the schema as headers with types and cell titles for long values", () => {
    renderPanel({
      page: { ...PAGE, table: [{ name: "x".repeat(200), n: 3 }] },
      totalRows: 1,
    });
    expect(screen.getByRole("columnheader", { name: /name.*string/ })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /n.*integer/ })).toBeInTheDocument();
    const cell = screen.getByTitle("x".repeat(200));
    expect(cell.textContent).toHaveLength(120);
    expect(cell.textContent?.endsWith("…")).toBe(true);
  });

  it("stringifies null and object cells", () => {
    renderPanel({
      page: { table: [{ name: null, n: { a: 1 } }], schema: [], rowCount: 1 },
      totalRows: 1,
    });
    expect(screen.getByText("null")).toBeInTheDocument();
    expect(screen.getByText('{"a":1}')).toBeInTheDocument();
  });

  it("asks to run the workflow when there are no operators", () => {
    renderPanel({ operators: [], activeOperatorId: null, page: null });
    expect(screen.getByText("Run the workflow to see results.")).toBeInTheDocument();
  });

  it("switches operators from the selector", async () => {
    const user = userEvent.setup();
    const props = renderPanel();
    await user.selectOptions(screen.getByRole("combobox", { name: "Operator" }), "op-filter");
    expect(props.onSelectOperator).toHaveBeenCalledWith("op-filter");
  });

  it("shows loading and no-output states", () => {
    const { unmount } = render(
      <ResultsPanel
        open
        onToggle={vi.fn()}
        operators={OPERATORS}
        activeOperatorId="op-csv"
        onSelectOperator={vi.fn()}
        page={null}
        pageIndex={1}
        pageSize={20}
        totalRows={0}
        onPage={vi.fn()}
        loading
        console={[]}
        errors={[]}
      />,
    );
    expect(screen.getByText("Loading results…")).toBeInTheDocument();
    unmount();
    renderPanel({ page: null, loading: false, totalRows: 0 });
    expect(screen.getByText("No output yet.")).toBeInTheDocument();
  });

  it("paginates with 1-based pages and a row range", async () => {
    const user = userEvent.setup();
    const props = renderPanel({ pageIndex: 2 });
    expect(screen.getByText("Rows 21–40 of 1,204")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 61")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    expect(props.onPage).toHaveBeenLastCalledWith(1);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(props.onPage).toHaveBeenLastCalledWith(3);
  });

  it("disables Previous on the first page and Next on the last", () => {
    const { unmount } = render(
      <ResultsPanel
        open
        onToggle={vi.fn()}
        operators={OPERATORS}
        activeOperatorId="op-csv"
        onSelectOperator={vi.fn()}
        page={PAGE}
        pageIndex={1}
        pageSize={20}
        totalRows={1204}
        onPage={vi.fn()}
        loading={false}
        console={[]}
        errors={[]}
      />,
    );
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    unmount();
    renderPanel({ pageIndex: 61, totalRows: 1204 });
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
    expect(screen.getByText("Rows 1,201–1,204 of 1,204")).toBeInTheDocument();
  });

  it("renders visualization HTML in a sandboxed iframe with only allow-scripts", () => {
    renderPanel({ snapshot: [{ "html-content": "<h1>Chart</h1>" }] });
    const frame = screen.getByTitle("Visualization of CSV File Scan");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    const srcdoc = frame.getAttribute("srcdoc") ?? "";
    expect(srcdoc).toMatch(/^<meta http-equiv="Content-Security-Policy"/);
    expect(srcdoc).toContain("connect-src 'none'");
    expect(srcdoc).toContain("<h1>Chart</h1>");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("switches to the console tab", async () => {
    const user = userEvent.setup();
    const messages: ConsoleMessage[] = [
      {
        workerId: "w1",
        timestamp: { seconds: 1, nanos: 0 },
        msgType: { name: "INFO" },
        source: "python",
        title: "Loading",
        message: "rows loaded",
      },
    ];
    renderPanel({ console: messages });
    await user.click(screen.getByRole("tab", { name: "Console" }));
    expect(screen.getByRole("tab", { name: "Console" })).toHaveAttribute("aria-selected", "true");
    const list = screen.getByRole("list", { name: "Console" });
    expect(within(list).getByText("Loading")).toBeInTheDocument();
    expect(within(list).getByText("rows loaded")).toBeInTheDocument();
  });

  it("shows an empty console", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("tab", { name: "Console" }));
    expect(screen.getByText("No console output.")).toBeInTheDocument();
  });

  it("lists errors with the operator label and expandable details, and counts them on the tab", async () => {
    const user = userEvent.setup();
    const errors: WorkflowFatalError[] = [
      {
        message: "division by zero",
        details: "traceback here",
        operatorId: "op-filter",
        workerId: "w1",
        type: { name: "RuntimeError" },
        timestamp: { seconds: 1, nanos: 0 },
      },
    ];
    renderPanel({ errors });
    expect(screen.getByRole("tab", { name: /Errors 1/ })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Errors/ }));
    const list = screen.getByRole("list", { name: "Errors" });
    expect(within(list).getByText("Filter")).toBeInTheDocument();
    expect(within(list).getByText(/division by zero/)).toBeInTheDocument();
    expect(within(list).getByText("traceback here")).toBeInTheDocument();
  });

  it("shows an agent run tab with the run's rows and a truncation note", async () => {
    const user = userEvent.setup();
    const result: RunResult = {
      operatorId: "op-filter",
      resultMode: "table",
      rows: [{ city: "Oslo" }],
      totalRowCount: 300,
      truncated: true,
    };
    renderPanel({ agentRunTab: { label: "Agent run #4", result, loading: false } });
    await user.click(screen.getByRole("tab", { name: "Agent run #4" }));
    expect(screen.getByText("Showing 1 of 300 rows (truncated)")).toBeInTheDocument();
    expect(screen.getByText("Oslo")).toBeInTheDocument();
  });

  it("shows loading and missing states for the agent run tab", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <ResultsPanel
        open
        onToggle={vi.fn()}
        operators={OPERATORS}
        activeOperatorId="op-csv"
        onSelectOperator={vi.fn()}
        page={null}
        pageIndex={1}
        pageSize={20}
        totalRows={0}
        onPage={vi.fn()}
        loading={false}
        console={[]}
        errors={[]}
        agentRunTab={{ label: "Agent run #4", result: null, loading: true }}
      />,
    );
    await user.click(screen.getByRole("tab", { name: "Agent run #4" }));
    expect(screen.getByText("Loading run result…")).toBeInTheDocument();
    unmount();
    renderPanel({ agentRunTab: { label: "Agent run #5", result: null, loading: false } });
    await user.click(screen.getByRole("tab", { name: "Agent run #5" }));
    expect(screen.getByText("No result for this run.")).toBeInTheDocument();
  });

  it("moves between tabs with the arrow, Home and End keys", async () => {
    const user = userEvent.setup();
    renderPanel();
    const result = screen.getByRole("tab", { name: "Result" });
    result.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Console" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Console" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Errors" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Result" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Errors" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Result" })).toHaveAttribute("aria-selected", "true");
  });

  it("only the selected tab is in the tab order", () => {
    renderPanel();
    expect(screen.getByRole("tab", { name: "Result" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: "Console" })).toHaveAttribute("tabindex", "-1");
  });
});

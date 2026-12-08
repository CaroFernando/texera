import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentRun, AgentRunStatus, RunOperatorSummary } from "@texera-v2/protocol";
import { RunCard, type RunCardProps } from "./RunCard";
import { operatorName } from "./proposal-fixtures";

const summary = (inputTuples: number, outputTuples: number, error: string | null = null): RunOperatorSummary => ({
  state: "Completed",
  inputTuples,
  outputTuples,
  totalRowCount: outputTuples,
  error,
  resultMode: "table",
  warnings: [],
});

function makeRun(status: AgentRunStatus, overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "run-1",
    wid: 33,
    chatId: "chat-1",
    messageId: "m-1",
    turnId: "turn-1",
    number: 4,
    agent: { handle: "texera", name: "Texera" },
    requestedBy: { uid: 2, name: "Ben Lee" },
    reason: "Check how many adults pass the filter",
    cuid: 7,
    targetOperatorIds: ["op-filter"],
    status,
    operators: {},
    errors: [],
    decidedBy: null,
    createdAt: "2026-12-07T09:00:00.000Z",
    startedAt: null,
    endedAt: null,
    ...overrides,
  };
}

function renderRun(run: AgentRun, overrides: Partial<RunCardProps> = {}) {
  const props: RunCardProps = {
    run,
    operatorName,
    canAct: true,
    onApprove: vi.fn(),
    onDeny: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<RunCard {...props} />);
  return props;
}

describe("RunCard", () => {
  it("asks for approval with the reason and targets", async () => {
    const user = userEvent.setup();
    const props = renderRun(makeRun("pending_approval"));
    expect(screen.getByText("Texera wants to run the workflow")).toBeInTheDocument();
    expect(screen.getByText("Check how many adults pass the filter")).toBeInTheDocument();
    expect(screen.getByText("Collects results from: Filter")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(props.onApprove).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Deny" }));
    expect(props.onDeny).toHaveBeenCalled();
  });

  it("says all results when there are no targets", () => {
    renderRun(makeRun("pending_approval", { targetOperatorIds: [] }));
    expect(screen.getByText("Collects results from: all results")).toBeInTheDocument();
  });

  it("explains the wait when the viewer cannot approve", () => {
    renderRun(makeRun("pending_approval"), { canAct: false });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText("Waiting for someone who can edit to approve.")).toBeInTheDocument();
  });

  it("shows the running state with a cancel action", async () => {
    const user = userEvent.setup();
    const props = renderRun(makeRun("running"));
    expect(screen.getByText("Running… (run #4)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel run" }));
    expect(props.onCancel).toHaveBeenCalled();
  });

  it("shows queued", () => {
    renderRun(makeRun("queued"));
    expect(screen.getByText("Queued… (run #4)")).toBeInTheDocument();
  });

  it("summarises a completed run per operator and opens results", async () => {
    const user = userEvent.setup();
    const onOpenResults = vi.fn();
    renderRun(
      makeRun("completed", {
        operators: { "op-filter": summary(1204, 310), "op-csv": summary(1204, 1204) },
      }),
      { onOpenResults },
    );
    expect(screen.getByText("Run #4 completed")).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(table).toHaveTextContent("Filter");
    expect(table).toHaveTextContent("1,204");
    expect(table).toHaveTextContent("310");
    await user.click(screen.getByRole("button", { name: "Open results for Filter" }));
    expect(onOpenResults).toHaveBeenCalledWith("op-filter");
  });

  it("caps the summary at six operators", () => {
    const operators = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`op-${i}`, summary(i, i)]));
    renderRun(makeRun("completed", { targetOperatorIds: [], operators }));
    expect(screen.getAllByRole("row")).toHaveLength(7);
  });

  it("shows errors for failed and timed-out runs", () => {
    const { unmount } = render(
      <RunCard
        run={makeRun("failed", { errors: ["Compilation failed at Filter"] })}
        operatorName={operatorName}
        canAct
        onApprove={vi.fn()}
        onDeny={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Run #4 failed")).toBeInTheDocument();
    expect(screen.getByText("Compilation failed at Filter")).toBeInTheDocument();
    unmount();
    renderRun(makeRun("timed_out"));
    expect(screen.getByText("Run #4 timed out")).toBeInTheDocument();
  });

  it("mutes cancelled and denied runs", () => {
    const { unmount } = render(
      <RunCard
        run={makeRun("cancelled")}
        operatorName={operatorName}
        canAct
        onApprove={vi.fn()}
        onDeny={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText("Run #4 cancelled")).toHaveClass("text-ink-3");
    unmount();
    renderRun(makeRun("denied"));
    expect(screen.getByText("Run #4 denied")).toBeInTheDocument();
  });

  it("disables actions and shows busy and error states", () => {
    renderRun(makeRun("pending_approval"), { busy: "Approving…", error: "Run is no longer pending" });
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByText("Approving…")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Run is no longer pending");
  });
});

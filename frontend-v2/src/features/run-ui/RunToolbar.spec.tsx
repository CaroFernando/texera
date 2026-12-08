import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DashboardComputingUnit, ExecutionState } from "@texera-v2/protocol";
import { RunToolbar, type RunToolbarProps } from "./RunToolbar";

const unit = (
  cuid: number,
  name: string,
  status: DashboardComputingUnit["status"] = "Running",
): DashboardComputingUnit => ({
  computingUnit: { cuid, uid: 1, name, creationTime: 0, type: "local", uri: "" },
  status,
  isOwner: true,
  accessPrivilege: "WRITE",
  ownerName: "Ana",
});

function renderToolbar(overrides: Partial<RunToolbarProps> = {}) {
  const props: RunToolbarProps = {
    units: [unit(1, "Local"), unit(2, "Big", "Pending")],
    cuid: 1,
    onSelectUnit: vi.fn(),
    state: "Uninitialized",
    connection: "connected",
    canRun: true,
    durationMs: 0,
    onRun: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onStop: vi.fn(),
    ...overrides,
  };
  render(<RunToolbar {...props} />);
  return props;
}

describe("RunToolbar", () => {
  it("runs when idle and the unit is chosen", async () => {
    const user = userEvent.setup();
    const props = renderToolbar();
    await user.click(screen.getByRole("button", { name: "Run" }));
    expect(props.onRun).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  });

  it("disables Run when the viewer cannot run or no unit is chosen", () => {
    renderToolbar({ canRun: false });
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  });

  it("lists units with their status and reports the selection", async () => {
    const user = userEvent.setup();
    const props = renderToolbar();
    const select = screen.getByRole("combobox", { name: "Computing unit" });
    expect(screen.getByRole("option", { name: "Big · Pending" })).toBeInTheDocument();
    await user.selectOptions(select, "2");
    expect(props.onSelectUnit).toHaveBeenCalledWith(2);
  });

  it("shows Pause and Stop while running, and Resume and Stop while paused", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<RunToolbar {...base({ state: "Running" })} />);
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    unmount();
    const props = base({ state: "Paused" });
    render(<RunToolbar {...props} />);
    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(props.onResume).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(props.onStop).toHaveBeenCalled();
  });

  it("disables Pause while the engine is pausing", () => {
    renderToolbar({ state: "Pausing" });
    expect(screen.getByRole("button", { name: "Pause" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });

  it("shows the state and elapsed time", () => {
    renderToolbar({ state: "Running" as ExecutionState, durationMs: 65_000 });
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("01:05")).toBeInTheDocument();
  });

  it("hints at a disconnect and while connecting", () => {
    const { unmount } = render(<RunToolbar {...base({ connection: "closed" })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Disconnected from the computing unit. Reconnecting…");
    unmount();
    render(<RunToolbar {...base({ connection: "connecting" })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Connecting…");
  });

  it("explains when there are no units", () => {
    renderToolbar({ units: [], cuid: null, noUnitsHint: "Ask an admin for a unit" });
    expect(screen.getByText("Ask an admin for a unit")).toBeInTheDocument();
  });
});

function base(overrides: Partial<RunToolbarProps>): RunToolbarProps {
  return {
    units: [unit(1, "Local")],
    cuid: 1,
    onSelectUnit: vi.fn(),
    state: "Uninitialized",
    connection: "connected",
    canRun: true,
    durationMs: 0,
    onRun: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onStop: vi.fn(),
    ...overrides,
  };
}

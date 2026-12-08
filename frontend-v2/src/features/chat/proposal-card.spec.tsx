import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProposalStatus } from "@texera-v2/protocol";
import { ProposalCard, type ProposalCardProps } from "./ProposalCard";
import { makeProposal, operatorName } from "./proposal-fixtures";
import { localIso } from "./test-helpers";

function renderCard(overrides: Partial<ProposalCardProps> = {}, proposal = makeProposal()) {
  const props: ProposalCardProps = {
    proposal,
    operatorName,
    canAct: true,
    onAccept: vi.fn(),
    onReject: vi.fn(),
    onRevert: vi.fn(),
    onRedo: vi.fn(),
    ...overrides,
  };
  render(<ProposalCard {...props} />);
  return props;
}

describe("ProposalCard", () => {
  it("shows the number, title, status and described changes with rationale", () => {
    renderCard();
    expect(screen.getByText("Proposal #4")).toBeInTheDocument();
    expect(screen.getByText("Filter adults")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.getByText("Change Filter: predicates")).toBeInTheDocument();
    expect(screen.getByText("Keep only adults")).toBeInTheDocument();
  });

  it("offers Accept, Reject and Focus on canvas while pending", async () => {
    const user = userEvent.setup();
    const props = renderCard({ onFocus: vi.fn(), onKeep: vi.fn() });
    await user.click(screen.getByRole("button", { name: "Accept" }));
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(props.onAccept).toHaveBeenCalledTimes(1);
    expect(props.onReject).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Keep locks" }));
    expect(props.onKeep).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Focus on canvas" })).toHaveAttribute("aria-pressed", "false");
  });

  it("toggles focus on the canvas and shows its state, without suggesting a click is needed to see it", async () => {
    const user = userEvent.setup();
    const onFocus = vi.fn();
    const { unmount } = render(
      <ProposalCard
        proposal={makeProposal()}
        operatorName={operatorName}
        canAct
        onAccept={vi.fn()}
        onReject={vi.fn()}
        onRevert={vi.fn()}
        onRedo={vi.fn()}
        onFocus={onFocus}
        focused={false}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Focus on canvas" }));
    expect(onFocus).toHaveBeenCalledWith(true);
    expect(screen.queryByText(/preview/i)).toBeNull();
    unmount();
    render(
      <ProposalCard
        proposal={makeProposal()}
        operatorName={operatorName}
        canAct
        onAccept={vi.fn()}
        onReject={vi.fn()}
        onRevert={vi.fn()}
        onRedo={vi.fn()}
        onFocus={onFocus}
        focused
      />,
    );
    expect(screen.getByRole("button", { name: "Focus on canvas" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Focus on canvas" }));
    expect(onFocus).toHaveBeenLastCalledWith(false);
  });

  it("labels a proposal made in someone's private chat with its owner", () => {
    renderCard({}, makeProposal({ origin: { chatVisibility: "private", ownerName: "Ben Lee" } }));
    expect(screen.getByText("from Ben Lee's private chat")).toBeInTheDocument();
  });

  it("has no private label for group proposals", () => {
    renderCard();
    expect(screen.queryByText(/private chat/)).toBeNull();
  });

  it("hides actions and explains who can accept when the viewer cannot act", () => {
    renderCard({ canAct: false });
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(screen.getByText("Only people who can edit this workflow can accept.")).toBeInTheDocument();
  });

  it("shows accepted with who accepted it and a revert action", async () => {
    const user = userEvent.setup();
    const props = renderCard(
      {},
      makeProposal({
        status: "accepted",
        decidedBy: { uid: 1, name: "Ana Ruiz" },
        decidedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
      }),
    );
    expect(screen.getByText(/Accepted by Ana Ruiz · 2 min ago/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Revert" }));
    expect(props.onRevert).toHaveBeenCalled();
  });

  it("says applied automatically for auto proposals", () => {
    renderCard({}, makeProposal({ status: "accepted", mode: "auto" }));
    expect(screen.getByText("Applied automatically")).toBeInTheDocument();
  });

  it("lists conflicts for stale proposals and offers to redo", async () => {
    const user = userEvent.setup();
    const props = renderCard(
      {},
      makeProposal({
        status: "stale",
        conflicts: [
          { entityId: "op-filter", label: "Filter", by: "Ana" },
          { entityId: "op-csv", label: "CSV File Scan", by: null },
        ],
      }),
    );
    expect(screen.getByText("Filter was changed by Ana")).toBeInTheDocument();
    expect(screen.getByText("CSV File Scan was changed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ask Texera to redo" }));
    expect(props.onRedo).toHaveBeenCalled();
  });

  it.each<[ProposalStatus, string]>([
    ["rejected", "Rejected"],
    ["superseded", "Superseded"],
    ["reverted", "Reverted"],
  ])("renders the %s state without actions", (status, label) => {
    renderCard({}, makeProposal({ status }));
    expect(screen.getByRole("region", { name: "Proposal #4" })).toHaveAttribute("data-status", status);
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Revert" })).toBeNull();
  });

  it("disables actions and shows a spinner while busy", () => {
    renderCard({ busy: "Accepting…" });
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
    expect(screen.getByRole("status", { name: "Accepting…" })).toBeInTheDocument();
    expect(screen.getByText("Accepting…")).toBeInTheDocument();
  });

  it("shows an error line", () => {
    renderCard({ error: "Proposal is stale" });
    expect(screen.getByRole("alert")).toHaveTextContent("Proposal is stale");
  });

  it("highlights the operators a change touches on hover", async () => {
    const user = userEvent.setup();
    const onHoverOperators = vi.fn();
    renderCard({ onHoverOperators });
    const item = screen.getByText("Change Filter: predicates").closest("li")!;
    await user.hover(item);
    expect(onHoverOperators).toHaveBeenLastCalledWith(["op-filter"]);
    await user.unhover(item);
    expect(onHoverOperators).toHaveBeenLastCalledWith([]);
  });

  it("shows the decision time for rejected proposals", () => {
    renderCard(
      {},
      makeProposal({
        status: "rejected",
        decidedBy: { uid: 1, name: "Ana Ruiz" },
        decidedAt: localIso(2026, 12, 7, 8, 0),
      }),
    );
    expect(screen.getByText(/Rejected by Ana Ruiz/)).toBeInTheDocument();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { FollowUp } from "@texera-v2/protocol";
import { FollowUpChip, type FollowUpChipProps } from "./FollowUpChip";

const NOW = new Date("2026-12-08T10:00:00.000Z").getTime();

function followUp(overrides: Partial<FollowUp> = {}): FollowUp {
  return {
    id: "f1",
    chatId: "chat-1",
    wid: 1,
    threadRootId: null,
    messageId: "m1",
    note: "Check whether the nightly dataset arrived",
    dueAt: new Date(NOW + 20 * 60_000).toISOString(),
    status: "pending",
    requestedBy: { uid: 2, name: "Ben Lee" },
    agent: { handle: "texera", name: "Texera" },
    detail: null,
    turnId: null,
    createdAt: new Date(NOW - 60_000).toISOString(),
    ...overrides,
  };
}

function renderChip(overrides: Partial<FollowUpChipProps> = {}, f: Partial<FollowUp> = {}) {
  return render(<FollowUpChip followUp={followUp(f)} {...overrides} />);
}

describe("FollowUpChip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the pending countdown with local due time and a Cancel button", () => {
    const due = new Date(NOW + 20 * 60_000);
    const hh = String(due.getHours()).padStart(2, "0");
    const mm = String(due.getMinutes()).padStart(2, "0");
    renderChip({ onCancel: vi.fn() });
    expect(screen.getByText(`Texera will check back in 20 min (${hh}:${mm})`)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Cancel follow-up: Check whether the nightly dataset arrived" }),
    ).toBeEnabled();
  });

  it("puts the note in the title", () => {
    const { container } = renderChip();
    expect(container.querySelector("[data-followup-id='f1']")).toHaveAttribute(
      "title",
      "Check whether the nightly dataset arrived",
    );
  });

  it("hides Cancel when onCancel is not given", () => {
    renderChip();
    expect(screen.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();
  });

  it("calls onCancel when Cancel is clicked", async () => {
    const onCancel = vi.fn();
    renderChip({ onCancel });
    fireEvent.click(screen.getByRole("button", { name: /Cancel follow-up/ }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("disables Cancel while cancelling", () => {
    renderChip({ onCancel: vi.fn(), cancelling: true });
    expect(screen.getByRole("button", { name: /Cancel follow-up/ })).toBeDisabled();
  });

  it("shows 'Checked back' when done, with no Cancel button", () => {
    const { container } = renderChip({ onCancel: vi.fn() }, { status: "done" });
    expect(screen.getByText(/^Checked back \d{2}:\d{2}$/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(container.querySelector("[data-status='done']")).not.toBeNull();
  });

  it("mutes cancelled and failed chips and shows their detail", () => {
    const { rerender } = render(
      <FollowUpChip followUp={followUp({ status: "cancelled", detail: "Cancelled by Ben Lee" })} />,
    );
    expect(screen.getByText("Follow-up cancelled")).toHaveClass("text-ink-3");
    expect(screen.getByText("(Cancelled by Ben Lee)")).toBeInTheDocument();

    rerender(<FollowUpChip followUp={followUp({ status: "failed", detail: "Login expired" })} />);
    expect(screen.getByText("Follow-up failed")).toBeInTheDocument();
    expect(screen.getByText("(Login expired)")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("refreshes the relative time every 30 seconds while pending", () => {
    renderChip();
    expect(screen.getByText(/will check back in 20 min/)).toBeInTheDocument();
    act(() => {
      vi.setSystemTime(NOW + 5 * 60_000);
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText(/will check back in 15 min/)).toBeInTheDocument();
  });

  it("does not tick once the follow-up is no longer pending", () => {
    const { rerender } = render(<FollowUpChip followUp={followUp()} />);
    rerender(<FollowUpChip followUp={followUp({ status: "done" })} />);
    act(() => {
      vi.setSystemTime(NOW + 25 * 60_000);
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText(/^Checked back/)).toBeInTheDocument();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { FollowUp } from "@texera-v2/protocol";
import { ScheduledFollowUps } from "./ScheduledFollowUps";

const NOW = new Date("2026-12-08T10:00:00.000Z").getTime();

function followUp(id: string, overrides: Partial<FollowUp> = {}): FollowUp {
  return {
    id,
    chatId: "chat-1",
    wid: 1,
    threadRootId: null,
    messageId: "m1",
    note: `note ${id}`,
    dueAt: new Date(NOW + 60 * 60_000).toISOString(),
    status: "pending",
    requestedBy: { uid: 2, name: "Ben Lee" },
    agent: { handle: "texera", name: "Texera" },
    detail: null,
    turnId: null,
    createdAt: new Date(NOW - 60_000).toISOString(),
    ...overrides,
  };
}

describe("ScheduledFollowUps", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing when there are no pending follow-ups", () => {
    const { container } = render(
      <ScheduledFollowUps followUps={[followUp("a", { status: "done" })]} onCancel={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the count of pending follow-ups and lists them when opened", async () => {
    render(
      <ScheduledFollowUps
        followUps={[followUp("a"), followUp("b"), followUp("c", { status: "cancelled" })]}
        onCancel={vi.fn()}
      />,
    );
    const toggle = screen.getByRole("button", { name: /2 scheduled/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const list = screen.getByRole("list", { name: "Scheduled follow-ups" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText("note a")).toBeInTheDocument();
    expect(within(items[0]).getByText(/Texera in 1 h/)).toBeInTheDocument();
    expect(within(items[0]).getByText(/requested by Ben Lee/)).toBeInTheDocument();
  });

  it("calls onCancel with the follow-up id", async () => {
    const onCancel = vi.fn();
    render(<ScheduledFollowUps followUps={[followUp("a"), followUp("b")]} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /2 scheduled/ }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel follow-up: note b" }));
    expect(onCancel).toHaveBeenCalledWith("b");
  });

  it("calls onOpen with the follow-up and closes the popover", async () => {
    const onOpen = vi.fn();
    const f = followUp("a");
    render(<ScheduledFollowUps followUps={[f]} onCancel={vi.fn()} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: /1 scheduled/ }));
    fireEvent.click(screen.getByRole("button", { name: "note a" }));
    expect(onOpen).toHaveBeenCalledWith(f);
    expect(screen.queryByRole("list", { name: "Scheduled follow-ups" })).not.toBeInTheDocument();
  });

  it("shows notes as plain text when onOpen is not given", async () => {
    render(<ScheduledFollowUps followUps={[followUp("a")]} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /1 scheduled/ }));
    expect(screen.queryByRole("button", { name: "note a" })).not.toBeInTheDocument();
    expect(screen.getByText("note a")).toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    render(<ScheduledFollowUps followUps={[followUp("a")]} onCancel={vi.fn()} />);
    const toggle = screen.getByRole("button", { name: /1 scheduled/ });
    fireEvent.click(toggle);
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(screen.queryByRole("list", { name: "Scheduled follow-ups" })).not.toBeInTheDocument();
  });
});

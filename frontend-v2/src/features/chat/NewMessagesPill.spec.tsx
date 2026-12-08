import { describe, expect, it, vi } from "vitest";
import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Message } from "@texera-v2/protocol";
import { NewMessagesPill } from "./NewMessagesPill";
import { useUnseenMessages } from "./use-unseen";
import { makeMessage } from "./test-helpers";

describe("NewMessagesPill", () => {
  it("is hidden while the view is at the bottom", () => {
    render(<NewMessagesPill visible={false} count={3} replying={false} onJump={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the count of new messages", () => {
    const { rerender } = render(<NewMessagesPill visible count={2} replying={false} onJump={vi.fn()} />);
    expect(screen.getByRole("button", { name: "2 new messages" })).toBeInTheDocument();
    rerender(<NewMessagesPill visible count={1} replying={false} onJump={vi.fn()} />);
    expect(screen.getByRole("button", { name: "1 new message" })).toBeInTheDocument();
  });

  it("says Texera is replying while an agent message is active", () => {
    render(<NewMessagesPill visible count={4} replying onJump={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Texera is replying…" })).toBeInTheDocument();
    expect(screen.queryByText(/new message/)).toBeNull();
  });

  it("announces the label politely", () => {
    render(<NewMessagesPill visible count={2} replying={false} onJump={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("2 new messages");
  });

  it("is hidden when there is nothing new and no reply", () => {
    render(<NewMessagesPill visible count={0} replying={false} onJump={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("calls onJump when clicked", async () => {
    const user = userEvent.setup();
    const onJump = vi.fn();
    render(<NewMessagesPill visible count={1} replying={false} onJump={onJump} />);
    await user.click(screen.getByRole("button", { name: "1 new message" }));
    expect(onJump).toHaveBeenCalledTimes(1);
  });
});

describe("useUnseenMessages", () => {
  const a = makeMessage({ id: "a" });
  const b = makeMessage({ id: "b" });
  const c = makeMessage({ id: "c" });
  const d = makeMessage({ id: "d" });
  const agent = (status: "thinking" | "done"): Message =>
    makeMessage({
      id: "ag",
      author: { kind: "agent", handle: "texera", name: "Texera" },
      agent: { turnId: "t", status } as Message["agent"],
    });

  it("counts messages that arrive after the reader left the bottom", () => {
    const { result, rerender } = renderHook(
      ({ messages, following }: { messages: Message[]; following: boolean }) => useUnseenMessages(messages, following),
      { initialProps: { messages: [a, b], following: true } },
    );
    expect(result.current.count).toBe(0);
    rerender({ messages: [a, b], following: false });
    rerender({ messages: [a, b, c, d], following: false });
    expect(result.current.count).toBe(2);
    rerender({ messages: [a, b, c, d], following: true });
    expect(result.current.count).toBe(0);
  });

  it("reports an active agent reply and not a finished one", () => {
    const { result, rerender } = renderHook(
      ({ messages }: { messages: Message[] }) => useUnseenMessages(messages, true),
      {
        initialProps: { messages: [a, agent("done")] },
      },
    );
    expect(result.current.replying).toBe(false);
    rerender({ messages: [a, agent("thinking")] });
    expect(result.current.replying).toBe(true);
  });
});

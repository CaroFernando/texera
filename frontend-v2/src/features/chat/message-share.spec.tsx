import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentMeta, Message } from "@texera-v2/protocol";
import { MessageItem, type MessageItemProps } from "./MessageItem";
import { makeMessage } from "./test-helpers";

const operatorName = () => undefined;

function agentMessage(agent: Partial<AgentMeta> & Pick<AgentMeta, "status">, extra: Partial<Message> = {}): Message {
  return makeMessage({
    id: "a1",
    author: { kind: "agent", handle: "texera", name: "Texera" },
    parts: [{ type: "text", text: "Here is the answer." }],
    agent: { turnId: "turn-1", steps: [], ...agent },
    ...extra,
  });
}

function renderItem(message: Message, overrides: Partial<MessageItemProps> = {}) {
  const props: MessageItemProps = {
    message,
    meUid: 1,
    operatorName,
    onReact: vi.fn(),
    ...overrides,
  };
  render(<MessageItem {...props} />);
  return props;
}

const SHARE = "Share to #general";

describe("share a finished agent reply", () => {
  it("offers the share action on a done agent reply and calls onShare with its id", async () => {
    const user = userEvent.setup();
    const props = renderItem(agentMessage({ status: "done" }), { onShare: vi.fn() });
    await user.click(screen.getByRole("button", { name: SHARE }));
    expect(props.onShare).toHaveBeenCalledWith("a1");
  });

  it("names the channel from shareTargetName", () => {
    renderItem(agentMessage({ status: "done" }), { onShare: vi.fn(), shareTargetName: "design" });
    expect(screen.getByRole("button", { name: "Share to #design" })).toBeInTheDocument();
  });

  it.each(["queued", "thinking", "working", "streaming", "failed", "cancelled"] as const)(
    "does not offer it for a %s reply",
    status => {
      renderItem(agentMessage({ status }), { onShare: vi.fn() });
      expect(screen.queryByRole("button", { name: SHARE })).toBeNull();
    },
  );

  it("does not offer it for a user message or a system message", () => {
    renderItem(makeMessage({ id: "u1" }), { onShare: vi.fn() });
    expect(screen.queryByRole("button", { name: SHARE })).toBeNull();
  });

  it("does not offer it for a deleted reply", () => {
    renderItem(agentMessage({ status: "done" }, { deletedAt: "2026-12-07T10:00:00.000Z" }), { onShare: vi.fn() });
    expect(screen.queryByRole("button", { name: SHARE })).toBeNull();
  });

  it("does not offer it when onShare is not given", () => {
    renderItem(agentMessage({ status: "done" }));
    expect(screen.queryByRole("button", { name: SHARE })).toBeNull();
  });

  it("shows Shared as a disabled state once shared", () => {
    renderItem(agentMessage({ status: "done" }), { onShare: vi.fn(), shared: true });
    expect(screen.queryByRole("button", { name: SHARE })).toBeNull();
    expect(screen.getByRole("button", { name: "Shared" })).toBeDisabled();
  });
});

describe("shared system messages", () => {
  const shared = makeMessage({
    id: "s1",
    author: { kind: "system", name: "System" } as Message["author"],
    parts: [{ type: "text", text: "Use a filter on age." }],
    shared: { byUid: 2, byName: "Ben Lee", agentName: "Texera" },
    agent: { turnId: "t1", steps: [], status: "done", proposalId: "p-1" } as AgentMeta,
  });

  it("shows who shared it from which private chat, then the reply text", () => {
    renderItem(shared);
    expect(screen.getByText("Ben Lee shared from a private chat with Texera")).toBeInTheDocument();
    expect(screen.getByText("Use a filter on age.")).toBeInTheDocument();
    expect(screen.getByText("Use a filter on age.").closest("[data-message-id]")).toHaveAttribute(
      "data-message-id",
      "s1",
    );
  });

  it("renders the proposal card of the shared reply", () => {
    renderItem(shared, {
      renderProposal: id => <div>{`card for ${id}`}</div>,
    });
    expect(screen.getByText("card for p-1")).toBeInTheDocument();
  });

  it("renders the run card of the shared reply", () => {
    const withRun = makeMessage({
      ...shared,
      agent: { turnId: "t1", steps: [], status: "done", runId: "r-9" } as AgentMeta,
    });
    renderItem(withRun, { renderRun: id => <div>{`run ${id}`}</div> });
    expect(screen.getByText("run r-9")).toBeInTheDocument();
  });

  it("does not render the share action on a shared message", () => {
    renderItem(shared, { onShare: vi.fn() });
    expect(screen.queryByRole("button", { name: SHARE })).toBeNull();
  });
});

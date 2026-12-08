import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageItem, type MessageItemProps } from "./MessageItem";
import { localIso, makeMessage } from "./test-helpers";
import type { Message } from "@texera-v2/protocol";

const operatorName = (id: string) => (id === "op-1" ? "Filter" : undefined);

function renderItem(message: Message, overrides: Partial<MessageItemProps> = {}) {
  const props: MessageItemProps = {
    message,
    meUid: 1,
    operatorName,
    onReact: vi.fn(),
    onHoverOperators: vi.fn(),
    onSelectOperator: vi.fn(),
    ...overrides,
  };
  render(<MessageItem {...props} />);
  return props;
}

describe("MessageItem", () => {
  it("shows reaction pills, highlights mine and toggles through onReact", async () => {
    const user = userEvent.setup();
    const message = makeMessage({
      id: "m1",
      reactions: [
        { emoji: "👍", uids: [1, 2] },
        { emoji: "💡", uids: [2] },
      ],
    });
    const props = renderItem(message);
    const thumbs = screen.getByRole("button", { name: "👍 2" });
    expect(thumbs).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "💡 1" })).toHaveAttribute("aria-pressed", "false");
    await user.click(thumbs);
    expect(props.onReact).toHaveBeenCalledWith("👍");
  });

  it("reacts from the hover toolbar", async () => {
    const user = userEvent.setup();
    const props = renderItem(makeMessage({ id: "m1" }));
    await user.click(screen.getByRole("button", { name: "React with 💡" }));
    expect(props.onReact).toHaveBeenCalledWith("💡");
  });

  it("opens the thread from the thread summary row", async () => {
    const user = userEvent.setup();
    const message = makeMessage({
      id: "m1",
      replyCount: 2,
      lastReplyAt: localIso(2026, 12, 7, 9, 30),
      replyAuthors: [{ uid: 2, name: "Ben Lee" }],
    });
    const props = renderItem(message, { onOpenThread: vi.fn() });
    const summary = screen.getByRole("button", { name: /2 replies/ });
    expect(summary).toHaveTextContent("Last reply 09:30");
    await user.click(summary);
    expect(props.onOpenThread).toHaveBeenCalled();
  });

  it("uses the singular for one reply", () => {
    renderItem(makeMessage({ id: "m1", replyCount: 1 }));
    expect(screen.getByRole("button", { name: /1 reply$/ })).toBeInTheDocument();
  });

  it("renders deleted messages as a muted placeholder without toolbar or reactions", () => {
    renderItem(
      makeMessage({
        id: "m1",
        deletedAt: localIso(2026, 12, 7, 9, 5),
        reactions: [{ emoji: "👍", uids: [1] }],
      }),
    );
    expect(screen.getByText("This message was deleted.")).toHaveClass("italic");
    expect(screen.queryByRole("button", { name: "React with 👍" })).toBeNull();
    expect(screen.queryByRole("button", { name: "👍 1" })).toBeNull();
  });

  it("marks edited messages", () => {
    renderItem(makeMessage({ id: "m1", editedAt: localIso(2026, 12, 7, 9, 2) }));
    expect(screen.getByText("(edited)")).toBeInTheDocument();
  });

  it("shows a live operator name and calls hover and click handlers", async () => {
    const user = userEvent.setup();
    const message = makeMessage({
      id: "m1",
      parts: [{ type: "operatorRef", operatorId: "op-1", label: "Old name" }],
    });
    const props = renderItem(message);
    const chip = screen.getByRole("button", { name: "Filter" });
    await user.hover(chip);
    expect(props.onHoverOperators).toHaveBeenLastCalledWith(["op-1"]);
    await user.unhover(chip);
    expect(props.onHoverOperators).toHaveBeenLastCalledWith([]);
    await user.click(chip);
    expect(props.onSelectOperator).toHaveBeenCalledWith("op-1");
  });

  it("shows a deleted operator as struck-through stored label, not clickable", () => {
    renderItem(
      makeMessage({
        id: "m1",
        parts: [{ type: "operatorRef", operatorId: "op-9", label: "Gone" }],
      }),
    );
    const deleted = screen.getByTitle("Deleted operator");
    expect(deleted).toHaveTextContent("Gone");
    expect(deleted).toHaveClass("line-through");
    expect(screen.queryByRole("button", { name: "Gone" })).toBeNull();
  });

  it("shows edit and delete only on my own messages", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const theirs = makeMessage({ id: "m2" });
    const { unmount } = render(
      <MessageItem
        message={theirs}
        meUid={1}
        operatorName={operatorName}
        onReact={vi.fn()}
        onEdit={onEdit}
        onDelete={onDelete}
      />,
    );
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    unmount();

    const mine = makeMessage({ id: "m3", author: { kind: "user", uid: 1, name: "Ana Ruiz" } });
    render(
      <MessageItem
        message={mine}
        meUid={1}
        operatorName={operatorName}
        onReact={vi.fn()}
        onEdit={onEdit}
        onDelete={onDelete}
      />,
    );
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const editor = screen.getByRole("textbox", { name: "Edit message" });
    await user.clear(editor);
    await user.type(editor, "updated");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).toHaveBeenCalledWith([{ type: "text", text: "updated" }]);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("shows the agent badge for agent authors", () => {
    renderItem(makeMessage({ id: "m1", author: { kind: "agent", handle: "texera", name: "Texera" } }));
    expect(screen.getByText("agent")).toBeInTheDocument();
  });

  it("renders system messages as a muted line", () => {
    renderItem(makeMessage({ id: "m1", author: { kind: "system" }, parts: [{ type: "text", text: "Chat created" }] }));
    expect(screen.getByText("Chat created")).toHaveClass("italic");
  });

  it("says which operator an anchored comment is about, unless showAnchor is off", () => {
    const anchored = makeMessage({ id: "m1", anchor: { operatorId: "op-1", label: "Filter" } });
    const { unmount } = render(
      <MessageItem message={anchored} meUid={1} operatorName={operatorName} onReact={vi.fn()} />,
    );
    expect(screen.getByText(/commented on/)).toBeInTheDocument();
    unmount();
    render(
      <MessageItem message={anchored} meUid={1} operatorName={operatorName} onReact={vi.fn()} showAnchor={false} />,
    );
    expect(screen.queryByText(/commented on/)).toBeNull();
  });

  it("hides the author header for compact rows", () => {
    renderItem(makeMessage({ id: "m1", createdAt: localIso(2026, 12, 7, 9, 3) }), { compact: true });
    expect(screen.queryByText("Ben Lee")).toBeNull();
    expect(screen.getByText("09:03")).toBeInTheDocument();
  });

  it("dims pending messages and hides their actions until the server confirms them", () => {
    const pendingMsg = makeMessage({
      id: "temp:abc",
      author: { kind: "user", uid: 1, name: "Ana Ruiz" },
      replyCount: 0,
    });
    renderItem(pendingMsg, { onOpenThread: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() });
    expect(screen.getByText("Sending…")).toBeInTheDocument();
    expect(screen.getByText("hello").closest("[data-message-id]")).toHaveClass("opacity-60");
    expect(screen.queryByRole("button", { name: "React with 👍" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reply in thread" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  });

  it("keeps the thread summary and hides hover actions on a deleted thread root", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    renderItem(
      makeMessage({
        id: "m1",
        deletedAt: localIso(2026, 12, 7, 9, 5),
        replyCount: 3,
        replyAuthors: [{ uid: 2, name: "Ben Lee" }],
        reactions: [{ emoji: "👍", uids: [1] }],
      }),
      { onOpenThread, onEdit: vi.fn(), onDelete: vi.fn() },
    );
    expect(screen.getByText("This message was deleted.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /3 replies/ }));
    expect(onOpenThread).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Reply in thread" })).toBeNull();
    expect(screen.queryByRole("button", { name: "React with 👍" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "👍 1" })).toBeNull();
  });
});

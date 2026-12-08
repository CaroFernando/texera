import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MessageList, type MessageListProps } from "./MessageList";
import { localIso, makeMessage } from "./test-helpers";

const operatorName = () => undefined;

function renderList(overrides: Partial<MessageListProps>) {
  const props: MessageListProps = {
    messages: [],
    meUid: 1,
    operatorName,
    onReact: vi.fn(),
    ...overrides,
  };
  render(<MessageList {...props} />);
  return props;
}

describe("MessageList", () => {
  it("shows Today and Yesterday day separators", () => {
    const base = new Date();
    base.setHours(9, 0, 0, 0);
    const yesterday = new Date(base);
    yesterday.setDate(yesterday.getDate() - 1);
    renderList({
      messages: [
        makeMessage({ id: "y", createdAt: yesterday.toISOString() }),
        makeMessage({ id: "t", createdAt: base.toISOString() }),
      ],
    });
    expect(screen.getByText("Yesterday")).toBeInTheDocument();
    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getAllByRole("separator")).toHaveLength(2);
  });

  it("groups consecutive messages from the same author into one header", () => {
    renderList({
      messages: [
        makeMessage({ id: "a", createdAt: localIso(2026, 12, 7, 9, 0), parts: [{ type: "text", text: "first" }] }),
        makeMessage({ id: "b", createdAt: localIso(2026, 12, 7, 9, 2), parts: [{ type: "text", text: "second" }] }),
      ],
    });
    expect(screen.getAllByText("Ben Lee")).toHaveLength(1);
    expect(screen.getByText("second")).toBeInTheDocument();
  });

  it("shows Load older messages at the top and calls onLoadOlder", async () => {
    const user = userEvent.setup();
    const props = renderList({
      messages: [makeMessage({ id: "a" })],
      hasOlder: true,
      onLoadOlder: vi.fn(),
    });
    await user.click(screen.getByRole("button", { name: "Load older messages" }));
    expect(props.onLoadOlder).toHaveBeenCalledTimes(1);
  });

  it("disables the load button while loading older messages", () => {
    renderList({ messages: [makeMessage({ id: "a" })], hasOlder: true, loadingOlder: true });
    expect(screen.getByRole("button", { name: /Loading/ })).toBeDisabled();
  });

  it("hides the load button when there is nothing older", () => {
    renderList({ messages: [makeMessage({ id: "a" })], hasOlder: false });
    expect(screen.queryByRole("button", { name: "Load older messages" })).toBeNull();
  });

  it("shows an empty state", () => {
    renderList({ messages: [] });
    expect(screen.getByText("No messages yet. Say hello to the team.")).toBeInTheDocument();
  });

  it("passes the message id to reaction callbacks", async () => {
    const user = userEvent.setup();
    const props = renderList({
      messages: [makeMessage({ id: "m-42", reactions: [{ emoji: "👀", uids: [] }] })],
    });
    await user.click(screen.getByRole("button", { name: "React with 👀" }));
    expect(props.onReact).toHaveBeenCalledWith("m-42", "👀");
  });
});

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Chat } from "@texera-v2/protocol";
import { ChannelHeader, type ChannelHeaderProps } from "./ChannelHeader";
import { MEMBERS } from "./test-helpers";

const CHATS: Chat[] = [
  {
    id: "chat-1",
    wid: 33,
    title: "general",
    archived: false,
    createdAt: "2026-12-07T09:00:00.000Z",
    lastMessageAt: null,
    unreadCount: 0,
  },
  {
    id: "chat-2",
    wid: 33,
    title: "random",
    archived: false,
    createdAt: "2026-12-07T09:00:00.000Z",
    lastMessageAt: null,
    unreadCount: 3,
  },
];

function renderHeader(overrides: Partial<ChannelHeaderProps> = {}) {
  const props: ChannelHeaderProps = {
    chats: CHATS,
    currentChatId: "chat-1",
    onSelectChat: vi.fn(),
    onCreateChat: vi.fn(),
    memberCount: MEMBERS.length,
    members: MEMBERS,
    ...overrides,
  };
  render(<ChannelHeader {...props} />);
  return props;
}

describe("ChannelHeader", () => {
  it("switches channel from the channel popover and shows unread badges", async () => {
    const user = userEvent.setup();
    const props = renderHeader();
    await user.click(screen.getByRole("button", { name: "general" }));
    expect(screen.getByRole("button", { name: /random/ })).toHaveTextContent("3");
    expect(screen.getByLabelText("3 unread")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /random/ }));
    expect(props.onSelectChat).toHaveBeenCalledWith("chat-2");
    expect(screen.queryByRole("button", { name: /random/ })).toBeNull();
  });

  it("validates new channel names before creating", async () => {
    const user = userEvent.setup();
    const props = renderHeader();
    await user.click(screen.getByRole("button", { name: "general" }));
    await user.click(screen.getByRole("button", { name: "+ New channel" }));
    const input = screen.getByLabelText("Channel name");

    await user.type(input, "#bad");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Names cannot start with #");

    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Name is required");

    await user.type(input, "a".repeat(81));
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Keep it under 80 characters");
    expect(props.onCreateChat).not.toHaveBeenCalled();
  });

  it("creates a trimmed channel name", async () => {
    const user = userEvent.setup();
    const props = renderHeader();
    await user.click(screen.getByRole("button", { name: "general" }));
    await user.click(screen.getByRole("button", { name: "+ New channel" }));
    await user.type(screen.getByLabelText("Channel name"), "  design  {Enter}");
    expect(props.onCreateChat).toHaveBeenCalledWith("design");
  });

  it("lists members with their access and marks online ones", async () => {
    const user = userEvent.setup();
    renderHeader({ onlineUids: [2] });
    await user.click(screen.getByRole("button", { name: "2 members" }));
    const list = screen.getByRole("list", { name: "Members" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Ana Ruiz");
    expect(items[0]).toHaveTextContent("Owner");
    expect(items[1]).toHaveTextContent("Ben Lee");
    expect(items[1]).toHaveTextContent("Can edit");
    expect(within(items[1]!).getByRole("img", { name: "online" })).toBeInTheDocument();
    expect(within(items[0]!).queryByRole("img", { name: "online" })).toBeNull();
  });
});

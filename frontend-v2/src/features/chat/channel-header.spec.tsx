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
    visibility: "group",
    ownerUid: null,
    archived: false,
    createdAt: "2026-12-07T09:00:00.000Z",
    lastMessageAt: null,
    unreadCount: 0,
  },
  {
    id: "chat-2",
    wid: 33,
    title: "random",
    visibility: "group",
    ownerUid: null,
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
    privateChat: null,
    onOpenPrivate: vi.fn(),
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

const PRIVATE: Chat = {
  id: "chat-p",
  wid: 33,
  title: "You + Texera",
  visibility: "private",
  ownerUid: 2,
  archived: false,
  createdAt: "2026-12-07T09:00:00.000Z",
  lastMessageAt: null,
  unreadCount: 2,
};

describe("ChannelHeader private chat", () => {
  it("lists You + Texera after the channels with a lock and its unread badge, and opens it via onOpenPrivate", async () => {
    const user = userEvent.setup();
    const props = renderHeader({ chats: [...CHATS, PRIVATE], privateChat: PRIVATE });
    await user.click(screen.getByRole("button", { name: "general" }));
    const menu = screen.getByRole("button", { name: /random/ }).parentElement as HTMLElement;
    const names = within(menu)
      .getAllByRole("button")
      .map(b => b.textContent ?? "");
    const privateIdx = names.findIndex(n => n.startsWith("You + Texera"));
    expect(privateIdx).toBeGreaterThan(names.findIndex(n => n.startsWith("random")));
    expect(within(menu).getByLabelText("2 unread")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /You \+ Texera/ }));
    expect(props.onOpenPrivate).toHaveBeenCalledTimes(1);
    expect(props.onSelectChat).not.toHaveBeenCalled();
  });

  it("offers You + Texera even before the private chat exists", async () => {
    const user = userEvent.setup();
    const props = renderHeader({ privateChat: null });
    await user.click(screen.getByRole("button", { name: "general" }));
    await user.click(screen.getByRole("button", { name: /You \+ Texera/ }));
    expect(props.onOpenPrivate).toHaveBeenCalledTimes(1);
  });

  it("never lists a private chat among the channels", async () => {
    const user = userEvent.setup();
    renderHeader({ chats: [...CHATS, PRIVATE], privateChat: PRIVATE });
    await user.click(screen.getByRole("button", { name: "general" }));
    // One entry for the private chat (the fixed row), one per group channel.
    expect(screen.getAllByRole("button", { name: /You \+ Texera/ })).toHaveLength(1);
    const menu = screen.getByRole("button", { name: /random/ }).parentElement as HTMLElement;
    expect(within(menu).getByRole("button", { name: /general/ })).toBeInTheDocument();
    expect(within(menu).getByRole("button", { name: /random/ })).toBeInTheDocument();
  });

  it("shows You + Texera, the subtitle and no member list when the current chat is private", () => {
    renderHeader({ chats: [...CHATS, PRIVATE], currentChatId: "chat-p", privateChat: PRIVATE });
    expect(screen.getByRole("button", { name: "You + Texera" })).toBeInTheDocument();
    expect(screen.getByText("Only you can see this chat")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /members/ })).toBeNull();
    expect(screen.queryByText("Owner")).toBeNull();
  });

  it("keeps the member count for group channels", () => {
    renderHeader({ privateChat: PRIVATE });
    expect(screen.getByRole("button", { name: `${MEMBERS.length} members` })).toBeInTheDocument();
    expect(screen.queryByText("Only you can see this chat")).toBeNull();
  });
});

describe("ChannelHeader scheduled slot", () => {
  it("renders the scheduled slot on the right side of the header", () => {
    const props: ChannelHeaderProps = {
      chats: CHATS,
      currentChatId: "chat-1",
      onSelectChat: vi.fn(),
      onCreateChat: vi.fn(),
      memberCount: MEMBERS.length,
      members: MEMBERS,
      privateChat: null,
      onOpenPrivate: vi.fn(),
      scheduled: <button type="button">2 scheduled slot</button>,
    };
    render(<ChannelHeader {...props} />);
    const slot = screen.getByRole("button", { name: "2 scheduled slot" });
    expect(slot.parentElement).toHaveClass("ml-auto");
    expect(slot.nextElementSibling).toHaveTextContent(`${MEMBERS.length} members`);
  });

  it("renders no extra slot when scheduled is omitted", () => {
    render(
      <ChannelHeader
        chats={CHATS}
        currentChatId="chat-1"
        onSelectChat={vi.fn()}
        onCreateChat={vi.fn()}
        memberCount={MEMBERS.length}
        members={MEMBERS}
        privateChat={null}
        onOpenPrivate={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: `${MEMBERS.length} members` })).toBeInTheDocument();
  });
});

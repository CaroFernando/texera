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
    autoTitle: false,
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
    autoTitle: false,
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
    privateChats: [],
    onNewPrivate: vi.fn(),
    onRenameChat: vi.fn(),
    onArchiveChat: vi.fn(),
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
  title: "Sizing the join",
  visibility: "private",
  ownerUid: 2,
  autoTitle: false,
  archived: false,
  createdAt: "2026-12-07T09:00:00.000Z",
  lastMessageAt: null,
  unreadCount: 2,
};

const PRIVATE_NEW: Chat = { ...PRIVATE, id: "chat-n", title: "New chat", autoTitle: true, unreadCount: 0 };
const PRIVATE_ARCHIVED: Chat = { ...PRIVATE, id: "chat-a", title: "Old notes", archived: true, unreadCount: 0 };

/** The popover rows of the private section, in DOM order (the buttons after "Your chats with Texera"). */
function sectionButtons(): HTMLElement[] {
  const heading = screen.getByText("Your chats with Texera");
  const section = heading.parentElement as HTMLElement;
  return within(section).getAllByRole("button") as HTMLElement[];
}

describe("ChannelHeader private chats section", () => {
  it("lists the caller's private chats under 'Your chats with Texera' with a lock and the unread badge", async () => {
    const user = userEvent.setup();
    const props = renderHeader({ chats: [...CHATS, PRIVATE, PRIVATE_NEW], privateChats: [PRIVATE, PRIVATE_NEW] });
    await user.click(screen.getByRole("button", { name: "general" }));

    const names = sectionButtons().map(b => b.textContent ?? "");
    expect(names[0]).toBe("+ New chat");
    expect(names[1]).toMatch(/^Sizing the join/);
    expect(names[2]).toMatch(/^New chat/);
    expect(within(sectionButtons()[1]!).getByLabelText("2 unread")).toBeInTheDocument();

    await user.click(sectionButtons()[1]!);
    expect(props.onSelectChat).toHaveBeenCalledWith("chat-p");
  });

  it("keeps private chats out of the channel list", async () => {
    const user = userEvent.setup();
    renderHeader({ chats: [...CHATS, PRIVATE], privateChats: [PRIVATE] });
    await user.click(screen.getByRole("button", { name: "general" }));
    const menu = screen.getByRole("button", { name: /random/ }).parentElement as HTMLElement;
    // The private row sits in its own section, once, after the group channels.
    expect(within(menu).getAllByRole("button", { name: /Sizing the join/ })).toHaveLength(1);
    expect(within(menu).getByRole("button", { name: /general/ })).toBeInTheDocument();
    expect(within(menu).getByRole("button", { name: /random/ })).toBeInTheDocument();
  });

  it("'+ New chat' calls onNewPrivate and closes the popover", async () => {
    const user = userEvent.setup();
    const props = renderHeader({ privateChats: [] });
    await user.click(screen.getByRole("button", { name: "general" }));
    await user.click(screen.getByRole("button", { name: "+ New chat" }));
    expect(props.onNewPrivate).toHaveBeenCalledTimes(1);
    expect(props.onSelectChat).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "+ New chat" })).toBeNull();
  });

  it("collapses archived private chats behind 'Archived (N)' and expands them on click", async () => {
    const user = userEvent.setup();
    const props = renderHeader({
      chats: [...CHATS, PRIVATE, PRIVATE_ARCHIVED],
      privateChats: [PRIVATE, PRIVATE_ARCHIVED],
    });
    await user.click(screen.getByRole("button", { name: "general" }));
    const toggle = screen.getByRole("button", { name: "Archived (1)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /Old notes/ })).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: /Old notes/ }));
    expect(props.onSelectChat).toHaveBeenCalledWith("chat-a");
  });

  it("shows no archived group when no private chat is archived", async () => {
    const user = userEvent.setup();
    renderHeader({ privateChats: [PRIVATE] });
    await user.click(screen.getByRole("button", { name: "general" }));
    expect(screen.queryByRole("button", { name: /Archived/ })).toBeNull();
  });

  it("shows an auto-named chat in muted italics", async () => {
    const user = userEvent.setup();
    renderHeader({ chats: [...CHATS, PRIVATE_NEW], currentChatId: "chat-n", privateChats: [PRIVATE_NEW] });
    const trigger = screen.getByRole("button", { name: "New chat" });
    expect(trigger.querySelector("span")).toHaveClass("italic");
    await user.click(trigger);
    const row = sectionButtons().find(b => (b.textContent ?? "").startsWith("New chat"));
    expect(row).toHaveAttribute("aria-current", "true");
  });

  it("never lists another user's private chat (only the given privateChats)", async () => {
    const user = userEvent.setup();
    renderHeader({ chats: [...CHATS, PRIVATE], privateChats: [] });
    await user.click(screen.getByRole("button", { name: "general" }));
    expect(screen.queryByRole("button", { name: /Sizing the join/ })).toBeNull();
  });
});

describe("ChannelHeader current private chat", () => {
  it("shows the chat title with a lock and 'Only you can see this chat', and no member list", () => {
    renderHeader({ chats: [...CHATS, PRIVATE], currentChatId: "chat-p", privateChats: [PRIVATE] });
    expect(screen.getByRole("button", { name: "Sizing the join" })).toBeInTheDocument();
    expect(screen.getByText("Only you can see this chat")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /members/ })).toBeNull();
    expect(screen.queryByText("Owner")).toBeNull();
  });

  it("truncates a long private title on one line with the full title in the title attribute", () => {
    const LONG = "Filter removes missing attendance for every sensor in the lab";
    renderHeader({
      chats: [...CHATS, { ...PRIVATE, title: LONG }],
      currentChatId: "chat-p",
      privateChats: [{ ...PRIVATE, title: LONG }],
    });
    const title = screen.getByTitle(LONG);
    expect(title).toHaveTextContent(LONG);
    expect(title).toHaveClass("truncate", "whitespace-nowrap", "min-w-0");
    const trigger = title.closest("button") as HTMLElement;
    expect(trigger).toHaveClass("min-w-0", "max-w-full");
    expect(trigger.querySelector("svg")).toHaveClass("shrink-0");
    expect(screen.getByText("Only you can see this chat")).toHaveClass("hidden", "sm:inline", "truncate");
  });

  it("keeps the member count for group channels", () => {
    renderHeader({ privateChats: [PRIVATE] });
    expect(screen.getByRole("button", { name: `${MEMBERS.length} members` })).toBeInTheDocument();
    expect(screen.queryByText("Only you can see this chat")).toBeNull();
  });

  it("renames the chat with the trimmed title", async () => {
    const user = userEvent.setup();
    const props = renderHeader({ chats: [...CHATS, PRIVATE], currentChatId: "chat-p", privateChats: [PRIVATE] });
    await user.click(screen.getByRole("button", { name: "Chat options" }));
    await user.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("Chat name");
    expect(input).toHaveValue("Sizing the join");
    await user.clear(input);
    await user.type(input, "  Join sizing  {Enter}");
    expect(props.onRenameChat).toHaveBeenCalledWith("chat-p", "Join sizing");
  });

  it("shows validation errors for a bad rename and does not call onRenameChat", async () => {
    const user = userEvent.setup();
    const props = renderHeader({ chats: [...CHATS, PRIVATE], currentChatId: "chat-p", privateChats: [PRIVATE] });
    await user.click(screen.getByRole("button", { name: "Chat options" }));
    await user.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("Chat name");

    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Name is required");

    await user.type(input, "#tag");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Names cannot start with #");

    await user.clear(input);
    await user.type(input, "a".repeat(81));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Keep it under 80 characters");
    expect(props.onRenameChat).not.toHaveBeenCalled();
  });

  it("cancels a rename without calling onRenameChat", async () => {
    const user = userEvent.setup();
    const props = renderHeader({ chats: [...CHATS, PRIVATE], currentChatId: "chat-p", privateChats: [PRIVATE] });
    await user.click(screen.getByRole("button", { name: "Chat options" }));
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Chat name")).toBeNull();
    expect(props.onRenameChat).not.toHaveBeenCalled();
  });

  it("archives the open chat, and unarchives an archived one", async () => {
    const user = userEvent.setup();
    const props = renderHeader({ chats: [...CHATS, PRIVATE], currentChatId: "chat-p", privateChats: [PRIVATE] });
    await user.click(screen.getByRole("button", { name: "Chat options" }));
    await user.click(screen.getByRole("button", { name: "Archive" }));
    expect(props.onArchiveChat).toHaveBeenCalledWith("chat-p", true);
  });

  it("unarchives an archived open chat and shows an Archived label", async () => {
    const user = userEvent.setup();
    const props = renderHeader({
      chats: [...CHATS, PRIVATE_ARCHIVED],
      currentChatId: "chat-a",
      privateChats: [PRIVATE_ARCHIVED],
    });
    expect(screen.getByText("Archived", { selector: "span" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Chat options" }));
    await user.click(screen.getByRole("button", { name: "Unarchive" }));
    expect(props.onArchiveChat).toHaveBeenCalledWith("chat-a", false);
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
      privateChats: [],
      onNewPrivate: vi.fn(),
      onRenameChat: vi.fn(),
      onArchiveChat: vi.fn(),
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
        privateChats={[]}
        onNewPrivate={vi.fn()}
        onRenameChat={vi.fn()}
        onArchiveChat={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: `${MEMBERS.length} members` })).toBeInTheDocument();
  });
});

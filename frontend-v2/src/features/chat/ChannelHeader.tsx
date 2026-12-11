import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { Chat, Member } from "@texera-v2/protocol";
import { ChevronDown, Hash, Lock, MoreHorizontal, Users } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { validateChannelTitle, validateChatTitle } from "./channel-title";

const ACCESS_LABEL: Record<Member["access"], string> = {
  OWNER: "Owner",
  WRITE: "Can edit",
  READ: "Can view",
};

export interface ChannelHeaderProps {
  chats: Chat[];
  currentChatId: string;
  onSelectChat: (chatId: string) => void;
  onCreateChat: (title: string) => void;
  memberCount: number;
  members: Member[];
  onlineUids?: number[];
  /** The caller's private chats on this workflow, archived ones included, in the order to show them (newest first). */
  privateChats: Chat[];
  /** "+ New chat": the caller creates a brand-new private chat and opens it. */
  onNewPrivate: () => void;
  /** Owner renames a private chat. The caller sends the patch; the title is already validated and trimmed. */
  onRenameChat: (chatId: string, title: string) => void;
  /** Owner archives (`true`) or unarchives (`false`) a private chat. */
  onArchiveChat: (chatId: string, archived: boolean) => void;
  /** Right-side header slot, e.g. the scheduled follow-ups button. Rendered before the members/private label. */
  scheduled?: ReactNode;
}

type Panel = "channels" | "members" | null;
type ChatMenu = "options" | "rename" | null;

/**
 * Channel bar: channel switcher with unread badges, "+ New channel", and the section "Your chats with Texera"
 * (the caller's private chats, "+ New chat", archived group). The open private chat has a small options menu
 * (rename, archive). A private chat shows no member list.
 */
export function ChannelHeader({
  chats,
  currentChatId,
  onSelectChat,
  onCreateChat,
  memberCount,
  members,
  onlineUids = [],
  privateChats,
  onNewPrivate,
  onRenameChat,
  onArchiveChat,
  scheduled,
}: ChannelHeaderProps) {
  const [panel, setPanel] = useState<Panel>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [chatMenu, setChatMenu] = useState<ChatMenu>(null);

  const channels = chats.filter(c => c.visibility === "group");
  const current = chats.find(c => c.id === currentChatId);
  const isPrivate = current?.visibility === "private";
  const activePrivate = privateChats.filter(c => !c.archived);
  const archivedPrivate = privateChats.filter(c => c.archived);

  const toggle = (p: Exclude<Panel, null>) => setPanel(open => (open === p ? null : p));
  const closeAll = () => {
    setPanel(null);
    setCreating(false);
    setDraft("");
    setError(null);
    setChatMenu(null);
  };

  const submitNew = (e: FormEvent) => {
    e.preventDefault();
    const problem = validateChannelTitle(draft);
    setError(problem);
    if (problem) return;
    onCreateChat(draft.trim());
    closeAll();
  };

  const submitRename = (e: FormEvent) => {
    e.preventDefault();
    if (!current) return;
    const problem = validateChatTitle(draft);
    setError(problem);
    if (problem) return;
    onRenameChat(current.id, draft.trim());
    closeAll();
  };

  const openRename = () => {
    if (!current) return;
    setDraft(current.title);
    setError(null);
    setChatMenu("rename");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") closeAll();
  };

  const privateRow = (c: Chat) => (
    <button
      key={c.id}
      type="button"
      aria-current={c.id === currentChatId ? "true" : undefined}
      onClick={() => {
        onSelectChat(c.id);
        closeAll();
      }}
      className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-paper"
    >
      <Lock size={12} className="shrink-0 text-ink-3" aria-hidden="true" />
      <span className={`truncate ${c.autoTitle ? "text-ink-3 italic" : ""}`}>{c.title}</span>
      {c.unreadCount > 0 && (
        <span
          aria-label={`${c.unreadCount} unread`}
          className="ml-auto rounded-full bg-agent px-1.5 text-[10.5px] font-semibold text-on-accent"
        >
          {c.unreadCount}
        </span>
      )}
    </button>
  );

  return (
    <div onKeyDown={onKeyDown} className="flex min-w-0 items-center gap-3 border-b border-line bg-surface px-4 py-2.5">
      <div className="relative min-w-0">
        <button
          type="button"
          aria-haspopup="true"
          aria-expanded={panel === "channels"}
          onClick={() => toggle("channels")}
          className="flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[14px] font-semibold text-ink hover:bg-ink/[0.06]"
        >
          {isPrivate ? (
            <Lock size={14} aria-hidden="true" className="shrink-0" />
          ) : (
            <Hash size={14} aria-hidden="true" className="shrink-0" />
          )}
          <span
            title={isPrivate ? (current?.title ?? "New chat") : undefined}
            className={`min-w-0 truncate whitespace-nowrap ${current?.autoTitle ? "text-ink-3 italic" : ""}`}
          >
            {isPrivate ? (current?.title ?? "New chat") : (current?.title ?? "channel")}
          </span>
          <ChevronDown size={14} className="shrink-0 text-ink-3" />
        </button>

        {panel === "channels" && (
          <div className="absolute top-full left-0 z-30 mt-1 w-64 rounded-lg border border-line bg-surface py-1 shadow-lg">
            {channels.map(c => (
              <button
                key={c.id}
                type="button"
                aria-current={c.id === currentChatId ? "true" : undefined}
                onClick={() => {
                  onSelectChat(c.id);
                  closeAll();
                }}
                className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-paper"
              >
                <Hash size={12} className="text-ink-3" />
                <span className="truncate">{c.title}</span>
                {c.unreadCount > 0 && (
                  <span
                    aria-label={`${c.unreadCount} unread`}
                    className="ml-auto rounded-full bg-agent px-1.5 text-[10.5px] font-semibold text-on-accent"
                  >
                    {c.unreadCount}
                  </span>
                )}
              </button>
            ))}

            <div className="mt-1 border-t border-line pt-1">
              <div className="px-3 pt-1 pb-0.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                Your chats with Texera
              </div>
              <button
                type="button"
                onClick={() => {
                  onNewPrivate();
                  closeAll();
                }}
                className="w-full cursor-pointer px-3 py-1.5 text-left text-[13px] text-ink-2 hover:bg-paper hover:text-ink"
              >
                + New chat
              </button>
              {activePrivate.map(privateRow)}
              {archivedPrivate.length > 0 && (
                <>
                  <button
                    type="button"
                    aria-expanded={archivedOpen}
                    onClick={() => setArchivedOpen(open => !open)}
                    className="w-full cursor-pointer px-3 py-1.5 text-left text-[12px] text-ink-3 hover:bg-paper hover:text-ink-2"
                  >
                    {`Archived (${archivedPrivate.length})`}
                  </button>
                  {archivedOpen && archivedPrivate.map(privateRow)}
                </>
              )}
            </div>

            <div className="mt-1 border-t border-line pt-1">
              {creating ? (
                <form onSubmit={submitNew} className="flex flex-col gap-1.5 px-2.5 py-1.5">
                  <Input
                    aria-label="Channel name"
                    placeholder="channel-name"
                    autoFocus
                    value={draft}
                    aria-invalid={error !== null}
                    onChange={e => {
                      setDraft(e.target.value);
                      setError(null);
                    }}
                  />
                  {error && (
                    <p role="alert" className="text-[11.5px] text-err">
                      {error}
                    </p>
                  )}
                  <div className="flex gap-1.5">
                    <Button type="submit" size="sm" variant="primary">
                      Create
                    </Button>
                    <Button size="sm" onClick={closeAll}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="w-full cursor-pointer px-3 py-1.5 text-left text-[13px] text-ink-2 hover:bg-paper hover:text-ink"
                >
                  + New channel
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {scheduled}
        {isPrivate && current ? (
          <>
            {current.archived && <span className="text-[11.5px] text-ink-3">Archived</span>}
            <span className="hidden truncate text-[12px] whitespace-nowrap text-ink-3 sm:inline">
              Only you can see this chat
            </span>
            <div className="relative">
              <button
                type="button"
                aria-label="Chat options"
                aria-haspopup="true"
                aria-expanded={chatMenu !== null}
                onClick={() => setChatMenu(open => (open === null ? "options" : null))}
                className="flex cursor-pointer items-center rounded-md p-1 text-ink-2 hover:bg-ink/[0.06] hover:text-ink"
              >
                <MoreHorizontal size={15} aria-hidden="true" />
              </button>

              {chatMenu !== null && (
                <div className="absolute top-full right-0 z-30 mt-1 w-64 rounded-lg border border-line bg-surface p-1 shadow-lg">
                  {chatMenu === "options" && (
                    <>
                      <button
                        type="button"
                        onClick={openRename}
                        className="w-full cursor-pointer px-3 py-1.5 text-left text-[13px] hover:bg-paper"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onArchiveChat(current.id, !current.archived);
                          setChatMenu(null);
                        }}
                        className="w-full cursor-pointer px-3 py-1.5 text-left text-[13px] hover:bg-paper"
                      >
                        {current.archived ? "Unarchive" : "Archive"}
                      </button>
                    </>
                  )}
                  {chatMenu === "rename" && (
                    <form onSubmit={submitRename} className="flex flex-col gap-1.5 px-2 py-1.5">
                      <Input
                        aria-label="Chat name"
                        autoFocus
                        value={draft}
                        aria-invalid={error !== null}
                        onChange={e => {
                          setDraft(e.target.value);
                          setError(null);
                        }}
                      />
                      {error && (
                        <p role="alert" className="text-[11.5px] text-err">
                          {error}
                        </p>
                      )}
                      <div className="flex gap-1.5">
                        <Button type="submit" size="sm" variant="primary">
                          Save
                        </Button>
                        <Button size="sm" onClick={() => setChatMenu(null)}>
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="relative">
            <button
              type="button"
              aria-expanded={panel === "members"}
              onClick={() => toggle("members")}
              className="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-ink-2 hover:bg-ink/[0.06] hover:text-ink"
            >
              <Users size={13} />
              {`${memberCount} members`}
            </button>

            {panel === "members" && (
              <div className="absolute top-full right-0 z-30 mt-1 w-72 rounded-lg border border-line bg-surface py-1 shadow-lg">
                <ul aria-label="Members">
                  {members.map(m => {
                    const online = onlineUids.includes(m.uid);
                    return (
                      <li key={m.uid} className="flex items-center gap-2.5 px-3 py-1.5">
                        <span className="relative shrink-0">
                          <Avatar name={m.name} size={24} />
                          {online && (
                            <span
                              role="img"
                              aria-label="online"
                              className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border-2 border-surface bg-ok"
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{m.name}</span>
                        <span className="rounded border border-line px-1 text-[10.5px] text-ink-2">
                          {ACCESS_LABEL[m.access]}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

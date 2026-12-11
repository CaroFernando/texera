import type { Chat, FollowUp, Message } from "@texera-v2/protocol";

export function makeMessage(overrides: Partial<Message> & { id: string }): Message {
  return {
    chatId: "c1",
    author: { kind: "user", uid: 2, name: "bob" },
    parts: [{ type: "text", text: overrides.id }],
    threadRootId: null,
    anchor: null,
    alsoToChannel: false,
    replyCount: 0,
    lastReplyAt: null,
    replyAuthors: [],
    reactions: [],
    context: null,
    clientMessageId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    shared: null,
    ...overrides,
  };
}

export function makeChat(overrides: Partial<Chat> & { id: string }): Chat {
  return {
    wid: 7,
    title: "general",
    visibility: "group",
    ownerUid: null,
    autoTitle: false,
    archived: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    lastMessageAt: null,
    unreadCount: 0,
    ...overrides,
  };
}

export function makeFollowUp(overrides: Partial<FollowUp> & { id: string }): FollowUp {
  return {
    chatId: "c1",
    wid: 7,
    threadRootId: null,
    messageId: null,
    note: "check the nightly dataset",
    dueAt: "2026-01-01T01:00:00.000Z",
    status: "pending",
    requestedBy: { uid: 2, name: "bob" },
    agent: { handle: "texera", name: "Texera" },
    detail: null,
    turnId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

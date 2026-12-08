import type { Member, Message } from "@texera-v2/protocol";

/** Local-time ISO string, so tests read the same in any timezone. */
export function localIso(year: number, month: number, day: number, hour = 9, minute = 0): string {
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

export function makeMessage(overrides: Partial<Message> & { id: string }): Message {
  return {
    chatId: "chat-1",
    author: { kind: "user", uid: 2, name: "Ben Lee" },
    parts: [{ type: "text", text: "hello" }],
    threadRootId: null,
    anchor: null,
    alsoToChannel: false,
    replyCount: 0,
    lastReplyAt: null,
    replyAuthors: [],
    reactions: [],
    context: null,
    clientMessageId: null,
    createdAt: localIso(2026, 12, 7, 9, 0),
    editedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

export const MEMBERS: Member[] = [
  { uid: 1, name: "Ana Ruiz", email: "ana@example.com", access: "OWNER" },
  { uid: 2, name: "Ben Lee", email: "ben@example.com", access: "WRITE" },
];

import type { Chat, Message, ServerFrame } from "@texera-v2/protocol";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import { queryKeys } from "@/lib/query";
import {
  applyFrame,
  applyMessageCreated,
  applyServerCopy,
  insertTempMessage,
  removeTempMessage,
  withReactionToggled,
  type ChannelData,
} from "./cache";
import { makeChat, makeMessage } from "./test-fixtures";

const ME = 1;
const BOB = 2;

let qc: QueryClient;

function channel(pages: Message[][]): ChannelData {
  return { pages, pageParams: pages.map((_, i) => (i === 0 ? undefined : `p${i}`)) };
}

function channelMessages(chatId = "c1"): Message[] {
  const data = qc.getQueryData<ChannelData>(queryKeys.channel(chatId));
  return data ? data.pages.flat() : [];
}

function chatList(wid = 7): Chat[] | undefined {
  return qc.getQueryData<Chat[]>(queryKeys.chats(wid));
}

function created(message: Message, opts: { activeChatId?: string | null; currentUid?: number } = {}) {
  applyFrame(qc, { type: "message.created", topic: `chat:${message.chatId}`, message }, { currentUid: ME, ...opts });
}

beforeEach(() => {
  qc = new QueryClient();
});

describe("message.created", () => {
  it("appends a channel root to the newest page", () => {
    const m1 = makeMessage({ id: "m1" });
    const m2 = makeMessage({ id: "m2" });
    const older = makeMessage({ id: "m0" });
    qc.setQueryData(queryKeys.channel("c1"), channel([[older], [m1, m2]]));

    created(makeMessage({ id: "m3" }));

    const data = qc.getQueryData<ChannelData>(queryKeys.channel("c1"))!;
    expect(data.pages.map(p => p.map(m => m.id))).toEqual([["m0"], ["m1", "m2", "m3"]]);
  });

  it("ignores a duplicate id", () => {
    qc.setQueryData(queryKeys.channel("c1"), channel([[makeMessage({ id: "m1" })]]));
    created(makeMessage({ id: "m1" }));
    expect(channelMessages().map(m => m.id)).toEqual(["m1"]);
  });

  it("replaces the temporary copy that has the same clientMessageId", () => {
    qc.setQueryData(queryKeys.channel("c1"), channel([[makeMessage({ id: "m1" })]]));
    insertTempMessage(
      qc,
      makeMessage({ id: "temp:cm1", clientMessageId: "cm1", author: { kind: "user", uid: ME, name: "me" } }),
    );
    expect(channelMessages().map(m => m.id)).toEqual(["m1", "temp:cm1"]);

    created(makeMessage({ id: "m9", clientMessageId: "cm1", author: { kind: "user", uid: ME, name: "me" } }));

    expect(channelMessages().map(m => m.id)).toEqual(["m1", "m9"]);
  });

  it("routes a thread reply to the thread, not the channel, and bumps the root", () => {
    const root = makeMessage({ id: "r1", replyCount: 1 });
    qc.setQueryData(queryKeys.channel("c1"), channel([[root]]));
    qc.setQueryData(queryKeys.thread("r1"), { root, replies: [] });

    created(makeMessage({ id: "re1", threadRootId: "r1", createdAt: "2026-02-01T00:00:00.000Z" }));

    expect(channelMessages().map(m => m.id)).toEqual(["r1"]);
    expect(channelMessages()[0]?.replyCount).toBe(2);
    expect(channelMessages()[0]?.lastReplyAt).toBe("2026-02-01T00:00:00.000Z");
    const thread = qc.getQueryData<{ root: Message; replies: Message[] }>(queryKeys.thread("r1"))!;
    expect(thread.replies.map(m => m.id)).toEqual(["re1"]);
    expect(thread.root.replyCount).toBe(2);
  });

  it("puts an alsoToChannel reply in both the channel and the thread", () => {
    const root = makeMessage({ id: "r1" });
    qc.setQueryData(queryKeys.channel("c1"), channel([[root]]));
    qc.setQueryData(queryKeys.thread("r1"), { root, replies: [] });

    created(makeMessage({ id: "re1", threadRootId: "r1", alsoToChannel: true }));

    expect(channelMessages().map(m => m.id)).toEqual(["r1", "re1"]);
    expect(qc.getQueryData<{ replies: Message[] }>(queryKeys.thread("r1"))!.replies.map(m => m.id)).toEqual(["re1"]);
  });

  it("adds an anchored comment root to the comments list", () => {
    qc.setQueryData<Message[]>(queryKeys.comments("c1"), []);
    created(makeMessage({ id: "k1", anchor: { operatorId: "op-1", label: "Filter" } }));
    expect(qc.getQueryData<Message[]>(queryKeys.comments("c1"))!.map(m => m.id)).toEqual(["k1"]);
  });

  it("bumps reply counts of a root in the comments list", () => {
    const anchored = makeMessage({ id: "k1", anchor: { operatorId: "op-1", label: "Filter" } });
    qc.setQueryData<Message[]>(queryKeys.comments("c1"), [anchored]);
    qc.setQueryData(queryKeys.channel("c1"), channel([[anchored]]));
    created(makeMessage({ id: "k1r", threadRootId: "k1" }));
    expect(qc.getQueryData<Message[]>(queryKeys.comments("c1"))![0]?.replyCount).toBe(1);
    expect(channelMessages()[0]?.replyCount).toBe(1);
  });

  it("does nothing when no cache is loaded", () => {
    created(makeMessage({ id: "m1" }));
    expect(qc.getQueryData(queryKeys.channel("c1"))).toBeUndefined();
  });

  it("bumps unread for others' channel messages in a chat that is not active", () => {
    qc.setQueryData(queryKeys.chats(7), [makeChat({ id: "c1" }), makeChat({ id: "c2" })]);

    created(makeMessage({ id: "m1", chatId: "c1" }), { activeChatId: "c2" });
    created(makeMessage({ id: "m2", chatId: "c1" }), { activeChatId: "c2" });

    const c1 = chatList()!.find(c => c.id === "c1")!;
    expect(c1.unreadCount).toBe(2);
    expect(c1.lastMessageAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("does not bump unread for the active chat, for the user's own messages, or for thread-only replies", () => {
    qc.setQueryData(queryKeys.chats(7), [makeChat({ id: "c1" })]);

    created(makeMessage({ id: "m1", chatId: "c1" }), { activeChatId: "c1" });
    created(makeMessage({ id: "m2", chatId: "c1", author: { kind: "user", uid: ME, name: "me" } }), {
      activeChatId: null,
    });
    created(makeMessage({ id: "m3", chatId: "c1", threadRootId: "m1" }), { activeChatId: null });

    expect(chatList()![0]!.unreadCount).toBe(0);
  });

  it("bumps unread for agent messages", () => {
    qc.setQueryData(queryKeys.chats(7), [makeChat({ id: "c1" })]);
    created(makeMessage({ id: "a1", chatId: "c1", author: { kind: "agent", handle: "texera", name: "Texera" } }), {
      activeChatId: null,
    });
    expect(chatList()![0]!.unreadCount).toBe(1);
  });
});

describe("message.updated", () => {
  it("replaces the message in the channel, the thread root, the replies and the comments", () => {
    const root = makeMessage({ id: "r1", anchor: { operatorId: "op", label: "L" } });
    const reply = makeMessage({ id: "re1", threadRootId: "r1" });
    qc.setQueryData(queryKeys.channel("c1"), channel([[root]]));
    qc.setQueryData(queryKeys.thread("r1"), { root, replies: [reply] });
    qc.setQueryData<Message[]>(queryKeys.comments("c1"), [root]);

    const edited = (m: Message, text: string) => ({
      ...m,
      parts: [{ type: "text" as const, text }],
      editedAt: "2026-03-01T00:00:00.000Z",
    });
    applyFrame(qc, { type: "message.updated", topic: "chat:c1", message: edited(root, "new root") });
    applyFrame(qc, { type: "message.updated", topic: "chat:c1", message: edited(reply, "new reply") });

    expect(channelMessages()[0]?.parts).toEqual([{ type: "text", text: "new root" }]);
    expect(qc.getQueryData<Message[]>(queryKeys.comments("c1"))![0]?.parts).toEqual([
      { type: "text", text: "new root" },
    ]);
    const thread = qc.getQueryData<{ root: Message; replies: Message[] }>(queryKeys.thread("r1"))!;
    expect(thread.root.parts).toEqual([{ type: "text", text: "new root" }]);
    expect(thread.replies[0]?.parts).toEqual([{ type: "text", text: "new reply" }]);
  });

  it("does not insert a message that is not cached", () => {
    qc.setQueryData(queryKeys.channel("c1"), channel([[makeMessage({ id: "m1" })]]));
    applyFrame(qc, { type: "message.updated", topic: "chat:c1", message: makeMessage({ id: "m2" }) });
    expect(channelMessages().map(m => m.id)).toEqual(["m1"]);
  });
});

describe("chat.created / chat.updated", () => {
  it("appends a new chat with no unread messages", () => {
    qc.setQueryData(queryKeys.chats(7), [makeChat({ id: "c1" })]);
    applyFrame(qc, {
      type: "chat.created",
      topic: "workflow:7",
      chat: {
        id: "c2",
        wid: 7,
        title: "design",
        archived: false,
        createdAt: "2026-01-02T00:00:00.000Z",
        lastMessageAt: null,
      },
    });
    expect(chatList()!.map(c => [c.id, c.title, c.unreadCount])).toEqual([
      ["c1", "general", 0],
      ["c2", "design", 0],
    ]);
  });

  it("updates a chat and keeps its unread count", () => {
    qc.setQueryData(queryKeys.chats(7), [makeChat({ id: "c1", unreadCount: 4 })]);
    applyFrame(qc, {
      type: "chat.updated",
      topic: "workflow:7",
      chat: {
        id: "c1",
        wid: 7,
        title: "renamed",
        archived: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        lastMessageAt: null,
      },
    });
    expect(chatList()![0]).toMatchObject({ title: "renamed", archived: true, unreadCount: 4 });
  });

  it("ignores a chat for a workflow whose list is not cached", () => {
    applyFrame(qc, {
      type: "chat.created",
      topic: "workflow:8",
      chat: {
        id: "c9",
        wid: 8,
        title: "x",
        archived: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        lastMessageAt: null,
      },
    });
    expect(qc.getQueryData(queryKeys.chats(8))).toBeUndefined();
  });
});

describe("other frames", () => {
  it("ignores typing, subscribed, pong and error frames", () => {
    qc.setQueryData(queryKeys.channel("c1"), channel([[makeMessage({ id: "m1" })]]));
    const frames: ServerFrame[] = [
      { type: "subscribed", topics: ["chat:c1"] },
      { type: "pong" },
      { type: "error", message: "nope" },
      { type: "typing", topic: "chat:c1", chatId: "c1", threadRootId: null, user: { uid: BOB, name: "bob" } },
    ];
    for (const f of frames) applyFrame(qc, f);
    expect(channelMessages().map(m => m.id)).toEqual(["m1"]);
  });
});

describe("temporary messages", () => {
  it("removeTempMessage drops the optimistic copy from every cache", () => {
    const temp = makeMessage({ id: "temp:cm1", clientMessageId: "cm1", threadRootId: "r1" });
    qc.setQueryData(queryKeys.thread("r1"), { root: makeMessage({ id: "r1" }), replies: [] });
    insertTempMessage(qc, temp);
    expect(qc.getQueryData<{ replies: Message[] }>(queryKeys.thread("r1"))!.replies.map(m => m.id)).toEqual([
      "temp:cm1",
    ]);

    removeTempMessage(qc, "cm1");
    expect(qc.getQueryData<{ replies: Message[] }>(queryKeys.thread("r1"))!.replies).toEqual([]);
  });

  it("applyMessageCreated keeps the server copy once when it arrives twice", () => {
    qc.setQueryData(queryKeys.channel("c1"), channel([[]]));
    const server = makeMessage({ id: "m5", clientMessageId: "cm5", author: { kind: "user", uid: ME, name: "me" } });
    applyMessageCreated(qc, server, { currentUid: ME });
    applyMessageCreated(qc, server, { currentUid: ME });
    expect(channelMessages().map(m => m.id)).toEqual(["m5"]);
  });
});

describe("reactions", () => {
  it("toggles the uid's reaction and keeps other reactors", () => {
    const base = makeMessage({ id: "m1", reactions: [{ emoji: "👍", uids: [BOB] }] });
    const added = withReactionToggled(base, "👍", ME);
    expect(added.reactions).toEqual([{ emoji: "👍", uids: [BOB, ME] }]);
    const removed = withReactionToggled(added, "👍", ME);
    expect(removed.reactions).toEqual([{ emoji: "👍", uids: [BOB] }]);
    const newEmoji = withReactionToggled(base, "🎉", ME);
    expect(newEmoji.reactions).toEqual([
      { emoji: "👍", uids: [BOB] },
      { emoji: "🎉", uids: [ME] },
    ]);
    const lastRemoved = withReactionToggled(withReactionToggled(base, "🎉", ME), "🎉", ME);
    expect(lastRemoved.reactions).toEqual([{ emoji: "👍", uids: [BOB] }]);
  });
});

describe("message.deleted", () => {
  it("keeps every cached copy as a tombstone and the replies of a deleted root", () => {
    const root = makeMessage({ id: "r1", anchor: { operatorId: "op", label: "L" } });
    const reply = makeMessage({ id: "re1", threadRootId: "r1" });
    qc.setQueryData(queryKeys.channel("c1"), channel([[root, makeMessage({ id: "m2" })]]));
    qc.setQueryData(queryKeys.thread("r1"), { root, replies: [reply] });
    qc.setQueryData<Message[]>(queryKeys.comments("c1"), [root]);

    applyFrame(qc, { type: "message.deleted", topic: "chat:c1", chatId: "c1", messageId: "re1" });
    const thread = qc.getQueryData<{ root: Message; replies: Message[] }>(queryKeys.thread("r1"))!;
    expect(thread.replies.map(m => m.id)).toEqual(["re1"]);
    expect(thread.replies[0]).toMatchObject({ parts: [], deletedAt: expect.any(String) });

    applyFrame(qc, { type: "message.deleted", topic: "chat:c1", chatId: "c1", messageId: "r1" });
    expect(channelMessages().map(m => m.id)).toEqual(["r1", "m2"]);
    expect(channelMessages()[0]).toMatchObject({ parts: [], deletedAt: expect.any(String) });
    expect(qc.getQueryData<Message[]>(queryKeys.comments("c1"))![0]).toMatchObject({ parts: [] });
    expect(qc.getQueryData<{ root: Message }>(queryKeys.thread("r1"))!.root).toMatchObject({ parts: [] });
  });
});

describe("reply stats race", () => {
  const self = { kind: "user" as const, uid: ME, name: "me" };

  function seedThread() {
    const root = makeMessage({ id: "r1", replyCount: 1 });
    qc.setQueryData(queryKeys.channel("c1"), channel([[root]]));
    qc.setQueryData(queryKeys.thread("r1"), { root, replies: [] });
    insertTempMessage(qc, makeMessage({ id: "temp:cm1", clientMessageId: "cm1", threadRootId: "r1", author: self }));
    return makeMessage({
      id: "re1",
      clientMessageId: "cm1",
      threadRootId: "r1",
      author: self,
      createdAt: "2026-02-01T00:00:00.000Z",
    });
  }

  it("counts the reply once when the socket frame is applied before the POST response", () => {
    const server = seedThread();
    created(server);
    applyServerCopy(qc, server);

    expect(channelMessages()[0]!.replyCount).toBe(2);
    expect(qc.getQueryData<{ root: Message; replies: Message[] }>(queryKeys.thread("r1"))!.root.replyCount).toBe(2);
    expect(qc.getQueryData<{ replies: Message[] }>(queryKeys.thread("r1"))!.replies.map(m => m.id)).toEqual(["re1"]);
  });

  it("when the POST response comes first, the root's stats come from its message.updated", () => {
    const server = seedThread();
    applyServerCopy(qc, server);
    created(server);
    expect(channelMessages()[0]!.replyCount).toBe(1);
    expect(qc.getQueryData<{ replies: Message[] }>(queryKeys.thread("r1"))!.replies.map(m => m.id)).toEqual(["re1"]);

    applyFrame(qc, {
      type: "message.updated",
      topic: "chat:c1",
      message: makeMessage({ id: "r1", replyCount: 2, lastReplyAt: server.createdAt }),
    });
    expect(channelMessages()[0]!.replyCount).toBe(2);
  });
});
